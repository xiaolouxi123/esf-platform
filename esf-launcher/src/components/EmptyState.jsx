import Icon from './Icon';

// 空 / 错 / 载 三种状态的同一副骨架：图标 + 一句结论 + 一句下一步 + 最多两个行动。
// 措辞约定：结论说“什么没成 / 什么还没有”，说明只说“怎么继续”，不解释系统内部。
export default function EmptyState({
  icon = 'spark',
  tone = 'neutral',
  title,
  hint,
  detail,
  action = null,
  actions = null,
  compact = false,
}) {
  const className = `empty-state${compact ? ' is-compact' : ''}${tone === 'error' ? ' is-error' : ''}${tone === 'loading' ? ' is-loading' : ''}`;
  return (
    <div className={className} role={tone === 'error' ? 'alert' : undefined}>
      <span className="empty-state-icon">
        <Icon name={icon} size={compact ? 16 : 20} />
      </span>
      <b>{title}</b>
      {hint ? <p>{hint}</p> : null}
      {detail ? <code className="empty-state-detail">{detail}</code> : null}
      {action || actions ? (
        <div className="empty-state-actions">
          {action}
          {actions}
        </div>
      ) : null}
    </div>
  );
}
