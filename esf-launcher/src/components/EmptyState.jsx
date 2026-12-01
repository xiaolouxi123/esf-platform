import Icon from './Icon';

/**
 * 统一的空态：图标 + 一句标题 + 一句说明 + 可选行动。
 * 只用于「内容区整块为空」，行内小空态（如「还没有版本历史」）不要用它。
 */
export default function EmptyState({ icon = 'spark', title, hint, action = null, compact = false }) {
  return (
    <div className={`empty-state${compact ? ' is-compact' : ''}`}>
      <span className="empty-state-icon" aria-hidden="true">
        <Icon name={icon} size={compact ? 18 : 22} />
      </span>
      {title ? <b>{title}</b> : null}
      {hint ? <p>{hint}</p> : null}
      {action}
    </div>
  );
}
