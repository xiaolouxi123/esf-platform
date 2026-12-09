import { Component } from 'react';
import EmptyState from './EmptyState';

// 页级兜底：某一页渲染抛错时只替换这一页，切到别的页自动恢复。
// 残留错误只在 console 里，界面只给“什么没成 + 怎么继续”。
export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
    this.reset = this.reset.bind(this);
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error('[boundary]', error, info?.componentStack);
  }

  componentDidUpdate(prevProps) {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  reset() {
    this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    const message = String(this.state.error?.message || this.state.error || '');
    return (
      <div className="page-state">
        <EmptyState
          icon="alert"
          tone="error"
          title="这个界面没有加载成功"
          hint="刚才的操作没有完成，可以重试；如果一直出现，把下面这行发给管理员。"
          detail={message.slice(0, 160) || '没有拿到错误详情'}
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
