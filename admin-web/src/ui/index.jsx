// 值班台组件库。
// 约定：输入类组件的 onChange 一律收「值」（字符串 / 布尔 / 数字），不收事件对象。
// 样式类名只在 styles.css 里定义；这里除了个别宽度，不写行内样式。
import { cloneElement, isValidElement, useEffect, useId, useRef, useState } from 'react';
import { fmtNumber } from '../lib/format';

export function cx(...parts) {
  return parts.filter(Boolean).join(' ');
}

/* ================= 图标 ================= */

const ICONS = {
  overview: (
    <>
      <path d="M4 19.5V4.5" />
      <path d="M4 19.5h16" />
      <path d="M8 15.5v-4" />
      <path d="M12 15.5v-7" />
      <path d="M16 15.5v-5" />
    </>
  ),
  rooms: (
    <>
      <rect x="3.5" y="4.5" width="17" height="6" rx="1.5" />
      <rect x="3.5" y="13.5" width="17" height="6" rx="1.5" />
      <path d="M7 7.5h.01" />
      <path d="M7 16.5h.01" />
    </>
  ),
  users: (
    <>
      <circle cx="9" cy="8" r="3.2" />
      <path d="M3.5 19a5.5 5.5 0 0 1 11 0" />
      <path d="M16 5.2a3.2 3.2 0 0 1 0 5.6" />
      <path d="M17.5 14.2a5.5 5.5 0 0 1 3 4.8" />
    </>
  ),
  assets: (
    <>
      <path d="M12 3.5l7.5 4.2v8.6L12 20.5l-7.5-4.2V7.7z" />
      <path d="M4.5 7.7L12 12l7.5-4.3" />
      <path d="M12 12v8.5" />
    </>
  ),
  notices: (
    <>
      <path d="M4 10v4a1 1 0 0 0 1 1h2l6 4V5L7 9H5a1 1 0 0 0-1 1z" />
      <path d="M17 9.5a3.5 3.5 0 0 1 0 5" />
    </>
  ),
  logs: (
    <>
      <path d="M8 6.5h11" />
      <path d="M8 12h11" />
      <path d="M8 17.5h11" />
      <path d="M4.5 6.5h.01" />
      <path d="M4.5 12h.01" />
      <path d="M4.5 17.5h.01" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="6.5" />
      <path d="M16 16l4.5 4.5" />
    </>
  ),
  refresh: (
    <>
      <path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3" />
      <path d="M19.5 4.5v4h-4" />
    </>
  ),
  reset: (
    <>
      <path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3" />
      <path d="M4.5 4.5v4h4" />
    </>
  ),
  x: <path d="M6 6l12 12M18 6L6 18" />,
  check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
  alert: (
    <>
      <path d="M12 4.5l8.5 15h-17z" />
      <path d="M12 10v4.5" />
      <path d="M12 17h.01" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 11v5.5" />
      <path d="M12 7.8h.01" />
    </>
  ),
  ban: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M6 6l12 12" />
    </>
  ),
  trash: (
    <>
      <path d="M4.5 7h15" />
      <path d="M9.5 7V4.5h5V7" />
      <path d="M6.5 7l1 12.5h9l1-12.5" />
      <path d="M10 11v5" />
      <path d="M14 11v5" />
    </>
  ),
  key: (
    <>
      <circle cx="8" cy="14.5" r="3.5" />
      <path d="M10.5 12L19 3.5" />
      <path d="M16 6.5l2.5 2.5" />
    </>
  ),
  logout: (
    <>
      <path d="M14 4.5H6.5v15H14" />
      <path d="M10.5 12h9" />
      <path d="M16.5 8.5L20 12l-3.5 3.5" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  edit: (
    <>
      <path d="M4.5 19.5h4L19 9a2.1 2.1 0 0 0-3-3L5.5 16.5z" />
      <path d="M14.5 7.5l3 3" />
    </>
  ),
  download: (
    <>
      <path d="M12 4.5v11" />
      <path d="M7.5 11.5L12 16l4.5-4.5" />
      <path d="M5 19.5h14" />
    </>
  ),
  upload: (
    <>
      <path d="M12 15.5v-11" />
      <path d="M7.5 8.5L12 4l4.5 4.5" />
      <path d="M5 19.5h14" />
    </>
  ),
  filter: <path d="M4.5 6h15l-6 7v5.5l-3 1.5V13z" />,
  'chevron-right': <path d="M9 6l6 6-6 6" />,
  'chevron-left': <path d="M15 6l-6 6 6 6" />,
  'chevron-down': <path d="M6 9l6 6 6-6" />,
  'chevron-up': <path d="M6 15l6-6 6 6" />,
  'arrow-up': (
    <>
      <path d="M12 19V5" />
      <path d="M6.5 10.5L12 5l5.5 5.5" />
    </>
  ),
  'arrow-down': (
    <>
      <path d="M12 5v14" />
      <path d="M6.5 13.5L12 19l5.5-5.5" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 7.5V12l3 2" />
    </>
  ),
  history: (
    <>
      <path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3" />
      <path d="M4.5 4.5v4h4" />
      <path d="M12 8v4l2.5 1.5" />
    </>
  ),
  shield: <path d="M12 3.5l7 2.5v5.5c0 4-3 7.3-7 9-4-1.7-7-5-7-9V6z" />,
  'shield-check': (
    <>
      <path d="M12 3.5l7 2.5v5.5c0 4-3 7.3-7 9-4-1.7-7-5-7-9V6z" />
      <path d="M9 12l2 2 4-4" />
    </>
  ),
  eye: (
    <>
      <path d="M2.5 12s3.5-6.5 9.5-6.5 9.5 6.5 9.5 6.5-3.5 6.5-9.5 6.5S2.5 12 2.5 12z" />
      <circle cx="12" cy="12" r="2.8" />
    </>
  ),
  lock: (
    <>
      <rect x="5.5" y="10.5" width="13" height="9" rx="1.5" />
      <path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" />
    </>
  ),
  unlock: (
    <>
      <rect x="5.5" y="10.5" width="13" height="9" rx="1.5" />
      <path d="M8.5 10.5V8a3.5 3.5 0 0 1 6.6-1.6" />
    </>
  ),
  kick: (
    <>
      <circle cx="9" cy="8" r="3.2" />
      <path d="M3.5 19a5.5 5.5 0 0 1 11 0" />
      <path d="M16.5 9.5l4.5 4.5" />
      <path d="M21 9.5l-4.5 4.5" />
    </>
  ),
  flag: (
    <>
      <path d="M5.5 20V4.5" />
      <path d="M5.5 5.5h11l-2 3.5 2 3.5h-11" />
    </>
  ),
  star: <path d="M12 4l2.4 5 5.6.7-4.1 3.8 1.1 5.5-5-2.7-5 2.7 1.1-5.5L4 9.7 9.6 9z" />,
  folder: <path d="M3.5 7A1.5 1.5 0 0 1 5 5.5h4l2 2.5h8a1.5 1.5 0 0 1 1.5 1.5v8a1.5 1.5 0 0 1-1.5 1.5H5a1.5 1.5 0 0 1-1.5-1.5z" />,
  file: (
    <>
      <path d="M6.5 3.5h7l4 4v13h-11z" />
      <path d="M13.5 3.5v4h4" />
    </>
  ),
  link: (
    <>
      <path d="M10 14a3.5 3.5 0 0 0 5 0l3-3a3.5 3.5 0 0 0-5-5l-1 1" />
      <path d="M14 10a3.5 3.5 0 0 0-5 0l-3 3a3.5 3.5 0 0 0 5 5l1-1" />
    </>
  ),
  copy: (
    <>
      <rect x="8.5" y="8.5" width="11" height="11" rx="1.5" />
      <path d="M15.5 8.5v-3A1.5 1.5 0 0 0 14 4H6a1.5 1.5 0 0 0-1.5 1.5V14A1.5 1.5 0 0 0 6 15.5h3" />
    </>
  ),
  ticket: (
    <>
      <path d="M4.5 8.5v-2h15v2a2 2 0 0 0 0 4v2h-15v-2a2 2 0 0 0 0-4z" />
      <path d="M13 6.5v8" strokeDasharray="2 2" />
    </>
  ),
  swords: (
    <>
      <path d="M5 5l10 10" />
      <path d="M19 5L9 15" />
      <path d="M5 19l3-3" />
      <path d="M19 19l-3-3" />
      <path d="M5 5v3h3" />
      <path d="M19 5v3h-3" />
    </>
  ),
  layers: (
    <>
      <path d="M12 4l8 4-8 4-8-4z" />
      <path d="M4 12l8 4 8-4" />
      <path d="M4 16l8 4 8-4" />
    </>
  ),
  send: (
    <>
      <path d="M20 4L10.5 13.5" />
      <path d="M20 4l-6.5 16-3-6.5L4 10.5z" />
    </>
  ),
  power: (
    <>
      <path d="M12 4v8" />
      <path d="M7 7.5a7.5 7.5 0 1 0 10 0" />
    </>
  ),
  inbox: (
    <>
      <path d="M4 13.5l2.5-8h11l2.5 8v5H4z" />
      <path d="M4 13.5h4.5l1.5 2.5h4l1.5-2.5H20" />
    </>
  ),
  sliders: (
    <>
      <path d="M4.5 7h9" />
      <path d="M17 7h2.5" />
      <path d="M4.5 17h2.5" />
      <path d="M11 17h8.5" />
      <circle cx="15.2" cy="7" r="2" />
      <circle cx="8.8" cy="17" r="2" />
    </>
  ),
  play: <path d="M7 5l12 7-12 7z" />,
};

export function Icon({ name, size = 16, className, strokeWidth = 1.8 }) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {ICONS[name] || ICONS.info}
    </svg>
  );
}

export function Spinner() {
  return <span className="spin" aria-hidden="true" />;
}

/* ================= 基础控件 ================= */

export function Button({ variant, size, icon, loading, block, className, children, disabled, type = 'button', ...rest }) {
  return (
    <button
      type={type}
      className={cx('btn', variant && 'is-' + variant, size && 'is-' + size, block && 'is-block', !children && 'is-icon', className)}
      disabled={disabled || loading}
      {...rest}
    >
      {loading ? <Spinner /> : icon ? <Icon name={icon} size={size === 'sm' ? 14 : 16} /> : null}
      {children}
    </button>
  );
}

export function Tag({ tone, size, dot, className, children }) {
  return (
    <span className={cx('tag', tone && 'is-' + tone, size === 'lg' && 'is-lg', className)}>
      {dot ? <span className="dot" /> : null}
      {children}
    </span>
  );
}

export function Dot({ tone }) {
  return <span className={cx('dot', tone && 'is-' + tone)} />;
}

/** 表单字段：标签是真的 label，和下面的控件关联（点标签能聚焦，读屏能念出来） */
export function Field({ label, hint, error, children }) {
  const id = useId();
  const control = isValidElement(children) && !children.props.id ? cloneElement(children, { id }) : children;
  return (
    <div className="field">
      {label ? (
        <label className="field-label" htmlFor={id}>
          {label}
        </label>
      ) : null}
      {control}
      {hint ? (
        <span className="field-hint" id={id + '-hint'}>
          {hint}
        </span>
      ) : null}
      {error ? (
        <span className="field-error" id={id + '-error'}>
          {error}
        </span>
      ) : null}
    </div>
  );
}

export function Input({ value, onChange, className, ...rest }) {
  return (
    <input
      className={cx('input', className)}
      value={value === undefined || value === null ? '' : value}
      onChange={onChange ? (event) => onChange(event.target.value) : undefined}
      {...rest}
    />
  );
}

export function Textarea({ value, onChange, className, rows = 3, ...rest }) {
  return (
    <textarea
      className={cx('textarea', className)}
      rows={rows}
      value={value === undefined || value === null ? '' : value}
      onChange={onChange ? (event) => onChange(event.target.value) : undefined}
      {...rest}
    />
  );
}

export function Select({ value, onChange, options, size, className, placeholder, ...rest }) {
  return (
    <select className={cx('select', size && 'is-' + size, className)} value={value} onChange={(event) => onChange(event.target.value)} {...rest}>
      {placeholder ? <option value="">{placeholder}</option> : null}
      {options.map((option) => (
        <option key={String(option.value)} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

export function Search({ value, onChange, placeholder = '搜索', className, autoFocus }) {
  return (
    <div className={cx('search', className)}>
      <Icon name="search" size={15} />
      <input
        className="input"
        value={value}
        placeholder={placeholder}
        autoFocus={autoFocus}
        onChange={(event) => onChange(event.target.value)}
      />
      {value ? (
        <button type="button" className="clear" onClick={() => onChange('')} aria-label="清空">
          <Icon name="x" size={13} />
        </button>
      ) : null}
    </div>
  );
}

export function Checkbox({ checked, indeterminate, onChange, disabled, label }) {
  const ref = useRef(null);
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = Boolean(indeterminate) && !checked;
  }, [indeterminate, checked]);
  return (
    <input
      ref={ref}
      type="checkbox"
      className="check"
      checked={Boolean(checked)}
      disabled={disabled}
      aria-label={label}
      onChange={(event) => onChange(event.target.checked)}
    />
  );
}

export function Switch({ checked, onChange, disabled, label }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked ? 'true' : 'false'}
      aria-label={label}
      className="switch"
      disabled={disabled}
      onClick={() => onChange(!checked)}
    />
  );
}

export function Seg({ value, onChange, options }) {
  return (
    <div className="seg" role="tablist">
      {options.map((option) => (
        <button
          key={String(option.value)}
          type="button"
          role="tab"
          aria-selected={value === option.value}
          className={cx(value === option.value && 'is-active')}
          onClick={() => onChange(option.value)}
        >
          {option.icon ? <Icon name={option.icon} size={14} /> : null}
          {option.label}
          {option.count !== undefined && option.count !== null ? <span className="count">{option.count}</span> : null}
        </button>
      ))}
    </div>
  );
}

/* ================= 容器与指标 ================= */

export function Card({ className, children }) {
  return <section className={cx('card', className)}>{children}</section>;
}

export function CardHead({ title, sub, icon, actions }) {
  return (
    <div className="card-head">
      {icon ? <Icon name={icon} size={17} /> : null}
      <div>
        <div className="card-title">{title}</div>
        {sub ? <div className="card-sub">{sub}</div> : null}
      </div>
      {actions ? <div className="card-actions">{actions}</div> : null}
    </div>
  );
}

export function CardBody({ flush, className, children }) {
  return <div className={cx('card-body', flush && 'is-flush', className)}>{children}</div>;
}

export function Kpi({ label, value, unit, foot, tone, icon, onClick }) {
  const Wrapper = onClick ? 'button' : 'div';
  return (
    <Wrapper className={cx('kpi', tone && 'is-' + tone, onClick && 'is-clickable')} type={onClick ? 'button' : undefined} onClick={onClick}>
      <div className="kpi-label">
        {icon ? <Icon name={icon} size={14} /> : null}
        {label}
      </div>
      <div className="kpi-value">
        {value}
        {unit ? <small>{unit}</small> : null}
      </div>
      {foot ? <div className="kpi-foot">{foot}</div> : null}
    </Wrapper>
  );
}

export function Stat({ label, value }) {
  return (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
    </div>
  );
}

export function Empty({ title, text, icon = 'inbox', action }) {
  return (
    <div className="empty">
      <Icon name={icon} size={28} />
      {title ? <div className="empty-title">{title}</div> : null}
      {text ? <div>{text}</div> : null}
      {action}
    </div>
  );
}

export function Banner({ tone, icon, children, action }) {
  const fallback = tone === 'bad' ? 'alert' : tone === 'ok' ? 'check' : tone === 'warn' ? 'alert' : 'info';
  return (
    <div className={cx('banner', tone && 'is-' + tone)}>
      <Icon name={icon || fallback} size={16} />
      <div className="grow">{children}</div>
      {action}
    </div>
  );
}

export function Skeleton({ rows = 5 }) {
  return (
    <div className="col" style={{ gap: 10, padding: 16 }}>
      {Array.from({ length: rows }).map((_, index) => (
        <div key={index} className="skeleton" style={{ height: 14, width: 100 - index * 7 + '%' }} />
      ))}
    </div>
  );
}

export function LoadError({ error, onRetry }) {
  return (
    <Banner
      tone="bad"
      action={
        onRetry ? (
          <Button size="sm" variant="ghost" icon="refresh" onClick={onRetry}>
            重试
          </Button>
        ) : null
      }
    >
      {(error && error.message) || '加载失败'}
    </Banner>
  );
}

export function KV({ items }) {
  return (
    <dl className="kv">
      {items.filter(Boolean).map(([label, value]) => (
        <div key={label} style={{ display: 'contents' }}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

export function SectionTitle({ children }) {
  return <h3 className="section-title">{children}</h3>;
}

export function Json({ value, compact }) {
  if (value === null || value === undefined) return <span className="dim">—</span>;
  const text = typeof value === 'string' ? value : JSON.stringify(value, null, compact ? 0 : 2);
  return <pre className={cx('json', compact && 'detail-json')}>{text}</pre>;
}

export function Progress({ value }) {
  return (
    <div className="progress" role="progressbar" aria-valuenow={value} aria-valuemin={0} aria-valuemax={100}>
      <i style={{ width: Math.max(0, Math.min(100, value)) + '%' }} />
    </div>
  );
}

export function Avatar({ name, large }) {
  const text = String(name || '?').trim();
  return <div className={cx('avatar', large && 'is-lg')}>{text ? text.slice(0, 1).toUpperCase() : '?'}</div>;
}

export function Tabs({ value, onChange, tabs }) {
  return (
    <div className="tabs" role="tablist">
      {tabs.filter(Boolean).map((tab) => (
        <button
          key={tab.value}
          type="button"
          role="tab"
          aria-selected={value === tab.value}
          className={cx('tab', value === tab.value && 'is-active')}
          onClick={() => onChange(tab.value)}
        >
          {tab.icon ? <Icon name={tab.icon} size={15} /> : null}
          {tab.label}
          {tab.count !== undefined && tab.count !== null ? <span className="count">{tab.count}</span> : null}
        </button>
      ))}
    </div>
  );
}

export function Pagination({ total, limit, offset, onOffset, onLimit, sizes, disabled }) {
  const safeLimit = Math.max(1, Number(limit) || 20);
  const count = Number(total) || 0;
  const pageCount = Math.max(1, Math.ceil(count / safeLimit));
  const page = Math.min(pageCount, Math.floor((Number(offset) || 0) / safeLimit) + 1);
  return (
    <div className="pagination">
      <span>
        共 <b className="num">{fmtNumber(count)}</b> 条
      </span>
      {onLimit && sizes ? (
        <select
          className="select is-sm"
          style={{ width: 96 }}
          value={safeLimit}
          disabled={disabled}
          aria-label="每页条数"
          onChange={(event) => onLimit(Number(event.target.value))}
        >
          {sizes.map((size) => (
            <option key={size} value={size}>
              {size} 条 / 页
            </option>
          ))}
        </select>
      ) : null}
      <div className="pages">
        <Button
          size="sm"
          variant="ghost"
          icon="chevron-left"
          aria-label="上一页"
          disabled={disabled || page <= 1}
          onClick={() => onOffset(Math.max(0, (page - 2) * safeLimit))}
        />
        <span className="num">
          第 {page} / {pageCount} 页
        </span>
        <Button
          size="sm"
          variant="ghost"
          icon="chevron-right"
          aria-label="下一页"
          disabled={disabled || page >= pageCount}
          onClick={() => onOffset(Math.min((pageCount - 1) * safeLimit, page * safeLimit))}
        />
      </div>
    </div>
  );
}

export function CopyButton({ text, label = '复制', size = 'sm' }) {
  const [done, setDone] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const area = document.createElement('textarea');
      area.value = text;
      document.body.appendChild(area);
      area.select();
      document.execCommand('copy');
      area.remove();
    }
    setDone(true);
    setTimeout(() => setDone(false), 1600);
  }
  return (
    <Button size={size} variant="ghost" icon={done ? 'check' : 'copy'} onClick={copy}>
      {done ? '已复制' : label}
    </Button>
  );
}

/** 抽屉里的小表格：只管把表头和行摆出来，空的时候给一句话 */
export function MiniTable({ head, rows, empty }) {
  if (!rows.length) return <div className="inline-note">{empty || '暂无记录'}</div>;
  return (
    <div className="table-wrap">
      <table className="table is-compact">
        <thead>
          <tr>
            {head.map((title) => (
              <th key={title}>{title}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((cells, index) => (
            <tr key={index}>
              {cells.map((cell, cellIndex) => (
                <td key={cellIndex}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ================= 抽屉与弹窗 ================= */

let overlaySeq = 0;
const overlayStack = [];

/** Escape 只关最上面那层：弹窗叠在抽屉上时，不会把抽屉一起关了 */
function useTopOverlay(onClose) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const [id] = useState(() => ++overlaySeq);
  useEffect(() => {
    overlayStack.push(id);
    const onKey = (event) => {
      if (event.key !== 'Escape') return;
      if (overlayStack[overlayStack.length - 1] !== id) return;
      event.preventDefault();
      closeRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      const index = overlayStack.indexOf(id);
      if (index >= 0) overlayStack.splice(index, 1);
    };
  }, [id]);
}

function Overlay({ kind, title, sub, onClose, children, footer, wide, narrow, locked }) {
  useTopOverlay(onClose);
  return (
    <div
      className={cx('overlay', 'is-' + kind)}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !locked) onClose();
      }}
    >
      <div
        className={cx(kind, wide && 'is-wide', narrow && 'is-narrow')}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === 'string' ? title : undefined}
      >
        <div className={kind + '-head'}>
          <div className="grow">
            <div className={kind + '-title'}>{title}</div>
            {sub ? <div className={kind + '-sub'}>{sub}</div> : null}
          </div>
          <Button variant="quiet" icon="x" aria-label="关闭" onClick={onClose} disabled={locked} />
        </div>
        <div className={kind + '-body'}>{children}</div>
        {footer ? <div className={kind + '-foot'}>{footer}</div> : null}
      </div>
    </div>
  );
}

export function Modal(props) {
  return <Overlay kind="modal" {...props} />;
}

export function Drawer(props) {
  return <Overlay kind="drawer" {...props} />;
}

/**
 * 处置确认框：可选「必须输入某段文字才放行」和「处置原因」。
 * onConfirm 收到 { reason }；成功后由调用方关掉弹窗。
 */
export function ActionDialog({
  open,
  title,
  description,
  confirmLabel = '确认',
  tone = 'primary',
  requireText,
  requireLabel,
  reason,
  pending,
  error,
  disabled,
  onConfirm,
  onClose,
  wide,
  children,
}) {
  const [typed, setTyped] = useState('');
  const [why, setWhy] = useState('');
  useEffect(() => {
    if (open) {
      setTyped('');
      setWhy('');
    }
  }, [open]);
  if (!open) return null;

  const reasonOk = !reason || !reason.required || why.trim().length > 0;
  const typedOk = !requireText || typed.trim() === requireText;
  const noop = () => {};

  return (
    <Modal
      title={title}
      wide={wide}
      locked={pending}
      onClose={pending ? noop : onClose}
      footer={
        <>
          <span className="spacer" />
          <Button variant="ghost" onClick={onClose} disabled={pending}>
            取消
          </Button>
          <Button
            variant={tone === 'danger' ? 'danger' : 'primary'}
            loading={pending}
            disabled={disabled || !reasonOk || !typedOk}
            onClick={() => onConfirm({ reason: why.trim() })}
          >
            {confirmLabel}
          </Button>
        </>
      }
    >
      <div className="col" style={{ gap: 14 }}>
        {description ? <Banner tone={tone === 'danger' ? 'warn' : 'info'}>{description}</Banner> : null}
        {children}
        {reason ? (
          <Field label={reason.label || '处置原因（写进日志）'} hint={reason.hint}>
            <Textarea
              value={why}
              onChange={setWhy}
              rows={2}
              placeholder={reason.placeholder || '例如：玩家卡在房间里 / 服务器重启后的遗留'}
            />
          </Field>
        ) : null}
        {requireText ? (
          <Field label={requireLabel || '输入「' + requireText + '」确认'}>
            <Input value={typed} onChange={setTyped} placeholder={requireText} className="mono" autoFocus />
          </Field>
        ) : null}
        {error ? <Banner tone="bad">{error}</Banner> : null}
      </div>
    </Modal>
  );
}

/* ================= 提示条 ================= */

export function Toasts({ items, onDismiss }) {
  if (!items.length) return null;
  return (
    <div className="toasts" role="status" aria-live="polite">
      {items.map((item) => (
        <div key={item.id} className={cx('toast', item.tone && 'is-' + item.tone)}>
          <Icon name={item.tone === 'bad' ? 'alert' : item.tone === 'ok' ? 'check' : 'info'} size={16} />
          <div className="grow">
            <div className="toast-title">{item.title}</div>
            {item.text ? <div className="toast-text">{item.text}</div> : null}
          </div>
          <button type="button" className="btn is-quiet is-icon is-sm" onClick={() => onDismiss(item.id)} aria-label="关闭提示">
            <Icon name="x" size={13} />
          </button>
        </div>
      ))}
    </div>
  );
}
