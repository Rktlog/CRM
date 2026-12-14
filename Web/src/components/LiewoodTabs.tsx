import { NavLink } from 'react-router-dom';

// The two tabs at the top of the Liewood pages: the sales orders, and the range with its pricing.
export default function LiewoodTabs() {
  const tab = ({ isActive }: { isActive: boolean }) => `lw-tab${isActive ? ' on' : ''}`;
  return (
    <nav className="lw-tabs" aria-label="Liewood">
      <NavLink to="/liewood" end className={tab}>Orders</NavLink>
      <NavLink to="/liewood/range" className={tab}>Range and pricing</NavLink>
    </nav>
  );
}
