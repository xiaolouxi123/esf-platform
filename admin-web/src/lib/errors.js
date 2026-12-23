// 接口错误：带 HTTP 状态与后端给的机器码，界面按 message 展示
export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}
