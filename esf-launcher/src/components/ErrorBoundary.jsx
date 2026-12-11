import { Component } from 'react';
import EmptyState from './EmptyState';
import { errorCode, errorText } from '../lib/errorText';

// 页级兜底：某一页渲染抛错时只替换这一页，切到别的页自动恢复。
//
// 2026-12-11 收口：界面上不再直接露出原始技术错误串（那是给开发者看的日志）。
// 现在只给「什么没成 + 怎么继续 + 一个错误编号」；原始错误与堆栈留在 console 里，
// 管理员拿界面上的错误编号去 console 里搜就能对上同一次崩溃。
export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null, code: '' };
    this.reset = this.reset.bind(this);
  }

  static getDerivedStateFromError(error) {
    return { error, code: errorCode(error) };
  }

  componentDidCatch(error, info) {
    console.error('[boundary]', this.state.code, error, info?.componentStack);
  }

  componentDidUpdate(prevProps) {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null, code: '' });
    }
  }

  reset() {
    this.setState({ error: null, code: '' });
  }

  render() {
    if (!this.state.error) return this.props.children;
    const hint = errorText(
      this.state.error,
      '刚才的操作没有完成，可以重试；如果一直出现，把错误编号发给管理员。'
    );

    return (
      <div className="page-state">
        <EmptyState
          icon="alert"
          tone="error"
          title="这个界面没有加载成功"
          hint={hint}
          detail={this.state.code ? `错误编号：${this.state.code}` : ''}
          action={(
            <button type="button" className="btn btn-primary" onClick={this.reset}>
              重试
            </button>
          )}
          actions={(
            <button type="button" className="btn btn-ghost" onClick={() => window.location.reload()}>
              重新加载
            </button>
          )}
        />
      </div>
    );
  }
}
