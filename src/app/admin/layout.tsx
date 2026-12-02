// Every admin tab uses the full viewport width (see .full-bleed-page in globals.css):
// admin pages are table-heavy and the site-wide max-w-6xl cap wastes wide screens.
export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return <div className="full-bleed-page">{children}</div>;
}
