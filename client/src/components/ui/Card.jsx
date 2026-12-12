export function Card({ as: Tag = 'section', className = '', children, ...rest }) {
  return (
    <Tag className={`rounded-2xl border border-line bg-card shadow-sm ${className}`} {...rest}>
      {children}
    </Tag>
  );
}
