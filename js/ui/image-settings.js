/* ============================================================
 * 设置页「图像生成」绑定：读取 / 保存本地图片接口配置
 * 模块：js/ui/image-settings.js（2.0-M2-2 新增）
 *
 * 安全：API Key 只写 localStorage（ppter.image.config），
 * 不回显到页脚、日志、导出 JSON 或截图标题。
 * ============================================================ */
import { $ } from '../core/dom.js';
import { toast } from '../core/utils.js';
import { getImageConfig, loadImageConfig, saveImageConfig } from '../ai/image-provider.js';

/**
 * 把配置同步到输入框
 */
function syncImageInputs() {
  const config = getImageConfig();
  const pairs = [
    ['#imageEndpoint', config.endpoint],
    ['#imageKey', config.key],
    ['#imageModel', config.model],
    ['#imageResolution', config.resolution]
  ];
  pairs.forEach(function (pair) {
    const node = $(pair[0]);
    if (node) node.value = pair[1] || '';
  });
  const toggle = $('#optImageEnabled');
  if (toggle) toggle.checked = config.enabled !== false;
}

/**
 * 绑定图像生成设置
 */
function bindImageSettings() {
  loadImageConfig();
  syncImageInputs();

  const saveBtn = $('#imageSaveBtn');
  if (saveBtn && !saveBtn.dataset.bound) {
    saveBtn.dataset.bound = '1';
    saveBtn.addEventListener('click', function () {
      const endpoint = $('#imageEndpoint') ? $('#imageEndpoint').value.trim() : '';
      const key = $('#imageKey') ? $('#imageKey').value.trim() : '';
      const model = $('#imageModel') ? $('#imageModel').value.trim() : '';
      const resolution = $('#imageResolution') ? $('#imageResolution').value.trim() : '';
      saveImageConfig({
        enabled: $('#optImageEnabled') ? $('#optImageEnabled').checked : true,
        endpoint: endpoint,
        key: key,
        model: model || 'kling-image-o1',
        resolution: resolution || '1k'
      });
      toast(key ? '图片配置已保存在本机浏览器' : '图片配置已保存（未填写 API Key 时不出图）');
    });
  }

  const clearBtn = $('#imageClearBtn');
  if (clearBtn && !clearBtn.dataset.bound) {
    clearBtn.dataset.bound = '1';
    clearBtn.addEventListener('click', function () {
      saveImageConfig({ key: '' });
      const keyInput = $('#imageKey');
      if (keyInput) keyInput.value = '';
      toast('已清除本机图片密钥', 'warn');
    });
  }

  const toggle = $('#optImageEnabled');
  if (toggle && !toggle.dataset.bound) {
    toggle.dataset.bound = '1';
    toggle.addEventListener('change', function () {
      saveImageConfig({ enabled: toggle.checked });
    });
  }
}

export { bindImageSettings, syncImageInputs };
