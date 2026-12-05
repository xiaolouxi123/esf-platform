import Icon from './Icon';

/**
 * 列表分页条（设计 v2：一屏放得下的看，放不下的分页，不做"滚一小截"）。
 * 页码从 1 开始；只有一页时整条隐藏，列表自己撑满。
 */
export default function Pager({ page = 1, pages = 1, total = 0, onChange, unit = '条' }) {
  if (pages <= 1) return null;
  return (
    <div className="pager">
      <span className="pager-count">
        共 {total} {unit}
      </span>
      <div className="pager-actions">
        <button
          type="button"
          className="pager-btn"
          disabled={page <= 1}
          onClick={() => onChange?.(page - 1)}
          aria-label="上一页"
        >
          <Icon name="chevronLeft" size={13} />
        </button>
        <span className="pager-page">
          {page} / {pages}
        </span>
        <button
          type="button"
          className="pager-btn"
          disabled={page >= pages}
          onClick={() => onChange?.(page + 1)}
          aria-label="下一页"
        >
          <Icon name="chevronRight" size={13} />
        </button>
      </div>
    </div>
  );
}
