/**
 * 三种头像状态的能量徽记：在线=武字气旋，专注=聚能准星，请勿打扰=封印铃。
 * 画在 32×32 的坐标里，颜色跟 currentColor（由各状态容器给色），
 * 小尺寸优先看轮廓，大尺寸（状态选择器 38px 圆盘）能看见细节。
 */
export default function PresenceGlyph({ mode = 'online', size = 24, className = '' }) {
  return (
    <svg
      className={`presence-glyph presence-glyph--${mode}${className ? ' ' + className : ''}`}
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {mode === 'online' ? (
        <>
          <g className="presence-glyph__ring">
            <circle cx="16" cy="16" r="12.4" strokeWidth="1.2" strokeDasharray="17 6.5 2 6.7" />
            <path d="M4.2 19.6c2.5-5.3 7.7-5.5 9.8-1.2" strokeWidth="1.25" />
            <path d="M27.8 12.4c-2.5 5.3-7.7 5.5-9.8 1.2" strokeWidth="1.25" />
          </g>
          <circle cx="16" cy="16" r="9.25" strokeWidth="0.9" opacity="0.38" />
          <text x="16" y="16.3" textAnchor="middle" dominantBaseline="central" fontSize="13.5" fontWeight="800" fill="currentColor" stroke="none" className="presence-glyph__han">武</text>
        </>
      ) : null}
      {mode === 'focus' ? (
        <>
          <g className="presence-glyph__ring">
            <circle cx="16" cy="16" r="11.35" strokeWidth="1.25" strokeDasharray="2.2 3.9" />
            <path d="M16 2.1v3.3M16 26.6v3.3M2.1 16h3.3M26.6 16h3.3" strokeWidth="1.55" />
          </g>
          <circle cx="16" cy="16" r="6.6" strokeWidth="1.7" />
          <circle cx="16" cy="16" r="1.45" fill="currentColor" stroke="none" />
          <path d="M16 7.1v2.7M16 22.2v2.7M7.1 16h2.7M22.2 16h2.7" strokeWidth="1.15" />
        </>
      ) : null}
      {mode === 'dnd' ? (
        <>
          <g className="presence-glyph__ring">
            <circle cx="16" cy="16" r="12.2" strokeWidth="1.1" strokeDasharray="1.7 4.3" opacity="0.68" />
          </g>
          <path d="M16 5.2c-4 0-6.3 2.8-6.3 6.8 0 4.5-1.5 6.1-2.9 7.6h18.4c-1.4-1.5-2.9-3.1-2.9-7.6 0-4-2.3-6.8-6.3-6.8Z" strokeWidth="1.6" />
          <path d="M12.8 23.4a3.3 3.3 0 0 0 6.4 0" strokeWidth="1.5" />
          <path d="M6.8 6.4 25.2 25.6" strokeWidth="2" />
        </>
      ) : null}
    </svg>
  );
}
