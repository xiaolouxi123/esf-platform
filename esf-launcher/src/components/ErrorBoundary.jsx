import { Component } from 'react';
import Icon from './Icon';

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

  reset() {
    this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    const message = String(this.state.error?.message || this.state.error || '');
    return (
      <div className="panel-error" role="alert">
        <span className="panel-error-icon">
          <Icon name="alert" size={22} />
        </span>
        <b>这个界面没有加载成功</b>
        <p>刚才的操作没有完成，可以重试；如果一直出现，把下面这行发给管理员。</p>
        <code>{message.slice(0, 160) || '未知错误'}</code>
        <div className="panel-error-actions">
          <button type="button" className="btn btn-primary" onClick={this.reset}>
            重试
          </button>
          <button type="button" className="btn btn-ghost" onClick={() => window.location.reload()}>
            重新加载
          </button>
        </div>
      </div>
    );
  }
}
