/**
 * 微信小程序 VisionKit 端侧本地 OCR 封装（0 云端费用、离线算力、保护隐私）
 * 依赖基础库 >= 2.27.0，需在手机微信真机环境运行（电脑模拟器无底层视觉引擎）
 */

const MAX_IMAGE_SIDE = 1280; // 限制长边像素，避免超清大图 RGBA 缓冲区过大导致低端机 OOM
const OCR_TIMEOUT_MS = 10000;

/**
 * 检查当前环境是否具备端侧 VisionKit OCR 运行条件
 */
function checkOCRSupport() {
  let platform = '';
  try {
    if (typeof wx.getDeviceInfo === 'function') {
      platform = (wx.getDeviceInfo().platform || '').toLowerCase();
    } else if (typeof wx.getSystemInfoSync === 'function') {
      platform = (wx.getSystemInfoSync().platform || '').toLowerCase();
    }
  } catch (e) {
    // ignore
  }

  if (platform === 'devtools') {
    return {
      supported: false,
      isDevtools: true,
      message: '微信电脑模拟器暂不支持底层硬件 VisionKit 视觉引擎，请点击上方「预览」或「真机调试」在手机微信上免费体验图片 OCR 检测。'
    };
  }

  if (typeof wx.createVKSession !== 'function' || typeof wx.createOffscreenCanvas !== 'function') {
    return {
      supported: false,
      isDevtools: false,
      message: '当前微信客户端版本过低，请升级微信至最新版本后重试（需基础库 >= 2.27.0）。'
    };
  }

  return {
    supported: true,
    isDevtools: false,
    message: ''
  };
}

/**
 * 读取图片并借助离屏 2D Canvas 提取等比缩放后的 RGBA ArrayBuffer
 */
function extractImageFrameBuffer(imagePath) {
  return new Promise((resolve, reject) => {
    wx.getImageInfo({
      src: imagePath,
      success(info) {
        let width = info.width || 0;
        let height = info.height || 0;
        if (!width || !height) {
          reject(new Error('无法读取图片尺寸信息'));
          return;
        }

        // 等比缩放控制内存占用
        if (width > MAX_IMAGE_SIDE || height > MAX_IMAGE_SIDE) {
          const ratio = Math.min(MAX_IMAGE_SIDE / width, MAX_IMAGE_SIDE / height);
          width = Math.max(1, Math.round(width * ratio));
          height = Math.max(1, Math.round(height * ratio));
        }

        try {
          const canvas = wx.createOffscreenCanvas({
            type: '2d',
            width,
            height
          });
          const ctx = canvas.getContext('2d');
          const img = canvas.createImage();

          img.onload = () => {
            try {
              ctx.clearRect(0, 0, width, height);
              ctx.drawImage(img, 0, 0, width, height);
              const imageData = ctx.getImageData(0, 0, width, height);
              resolve({
                frameBuffer: imageData.data.buffer,
                width,
                height
              });
            } catch (drawErr) {
              reject(new Error('提取图片像素失败：' + (drawErr.message || drawErr)));
            }
          };

          img.onerror = () => {
            reject(new Error('离屏画布加载图片失败'));
          };

          img.src = imagePath;
        } catch (canvasErr) {
          reject(new Error('创建离屏画布失败：' + (canvasErr.message || canvasErr)));
        }
      },
      fail(err) {
        reject(new Error((err && err.errMsg) || '读取所选图片失败'));
      }
    });
  });
}

/**
 * 对单张本地图片执行 VisionKit 静态图 OCR 文字提取
 * @param {string} imagePath 临时文件路径
 * @returns {Promise<{ text: string, lines: string[] }>}
 */
function recognizeSingleImage(imagePath) {
  return new Promise((resolve, reject) => {
    const envCheck = checkOCRSupport();
    if (!envCheck.supported) {
      reject(new Error(envCheck.message));
      return;
    }

    extractImageFrameBuffer(imagePath)
      .then(({ frameBuffer, width, height }) => {
        let settled = false;
        let session = null;
        let timer = null;

        const cleanup = () => {
          if (timer) {
            clearTimeout(timer);
            timer = null;
          }
          if (session) {
            try {
              session.destroy();
            } catch (e) {
              // ignore destroy error
            }
            session = null;
          }
        };

        const finishResolve = (lines) => {
          if (settled) return;
          settled = true;
          cleanup();
          const cleanLines = (lines || [])
            .map((t) => (t || '').trim())
            .filter(Boolean);
          resolve({
            lines: cleanLines,
            text: cleanLines.join('\n')
          });
        };

        const finishReject = (errMsg) => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(new Error(errMsg));
        };

        try {
          session = wx.createVKSession({
            track: {
              OCR: { mode: 2 } // 2 = 静态图像手动传入检测模式
            },
            version: 'v1'
          });
        } catch (createErr) {
          finishReject('初始化端侧 OCR 会话失败：' + (createErr.message || createErr));
          return;
        }

        session.on('updateAnchors', (anchors) => {
          const lines = Array.isArray(anchors)
            ? anchors.map((item) => item && item.text).filter(Boolean)
            : [];
          finishResolve(lines);
        });

        // 若图片中完全不含任何可识别文字，部分机型可能不回调或超时，超时后视作未检出文字
        timer = setTimeout(() => {
          finishResolve([]);
        }, OCR_TIMEOUT_MS);

        session.start((errno) => {
          if (errno) {
            finishReject('启动 VisionKit OCR 引擎失败（错误码 ' + errno + '），请在手机真机环境下重试');
            return;
          }

          try {
            session.runOCR({
              frameBuffer,
              width,
              height
            });
          } catch (runErr) {
            finishReject('执行端侧 OCR 识别异常：' + (runErr.message || runErr));
          }
        });
      })
      .catch((err) => {
        reject(err);
      });
  });
}

/**
 * 批量串行识别多张笔记配图（串行执行防止并发创建多个 VKSession 抢占硬件资源）
 * @param {string[]} imagePaths 图片临时路径列表
 * @param {(current: number, total: number) => void} onProgress 进度回调
 */
async function recognizeImagesSequentially(imagePaths, onProgress) {
  const results = [];
  const total = imagePaths.length;

  for (let i = 0; i < total; i++) {
    if (typeof onProgress === 'function') {
      onProgress(i + 1, total);
    }
    const itemResult = await recognizeSingleImage(imagePaths[i]);
    results.push({
      index: i,
      imagePath: imagePaths[i],
      text: itemResult.text,
      lines: itemResult.lines
    });
  }

  return results;
}

module.exports = {
  checkOCRSupport,
  recognizeSingleImage,
  recognizeImagesSequentially
};
