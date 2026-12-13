/** White panel with 8px corners and a soft shadow (no border), the base of feed cards and side panels. */
export function Card({ as: Tag = 'section', className = '', children, ...rest }) {
  return (
    <Tag
      className={`rounded-2xl bg-card shadow-card dark:shadow-none dark:ring-1 dark:ring-line ${className}`}
      {...rest}
    >
      {children}
    </Tag>
  );
}
