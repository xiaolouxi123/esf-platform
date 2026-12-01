/**
 * 统一的应用内对话框（替代 window.confirm / window.prompt）。
 * 返回 Promise：确认/提交得到 true 或输入值；取消得到 false / null。
 * DialogHost 未挂载时退回原生对话框，保证调用点永远有结果。
 */

const fallback = {
  confirm(options) {
    const text = [options.title, options.message].filter(Boolean).join('\n');
    return typeof window.confirm === 'function' ? window.confirm(text) : false;
  },
  prompt(options) {
    const text = [options.title, options.message].filter(Boolean).join('\n');
    return typeof window.prompt === 'function'
      ? window.prompt(text, options.defaultValue || '')
      : null;
  },
};

let host = null;

export function registerDialogHost(value) {
  host = value;
  return () => {
    if (host === value) host = null;
  };
}

function request(kind, options = {}) {
  if (!host) return Promise.resolve(fallback[kind](options));
  return host.open({ kind, ...options });
}

export function askConfirm(options = {}) {
  return request('confirm', options);
}

export function askText(options = {}) {
  return request('prompt', options);
}

export default { confirm: askConfirm, prompt: askText };
