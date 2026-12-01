// Breadcrumb on every signed-in page, built from the route table: Ringkasan › menu item › page › detail.
// A page whose title equals its menu item adds no extra step (Pelanggan, Follow Up); a customer profile ends with
// the customer's name (read from the profile query cache, so no extra request).
import { Fragment } from 'react';
import { Link, useLocation } from 'react-router';
import { ChevronRight, Home } from 'lucide-react';
import type { Role } from '../domain/username';
import { useCustomerDetail } from '../features/customers/data';
import { crumbsFor } from './routes';

export function Breadcrumbs({ role }: { role: Role }) {
  const { pathname } = useLocation();
  const customerId = pathname.match(/^\/pelanggan\/([^/]+)$/)?.[1];
  const customer = useCustomerDetail(customerId);
  const trail = crumbsFor(pathname, role, customer.data?.customer.display_name);
  return (
    <nav aria-label="Breadcrumb" className="mb-2 min-w-0">
      <ol className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-0.5 text-xs text-slate-500">
        {trail.map((c, i) => (
          <Fragment key={`${i}-${c.label}`}>
            {i > 0 && <li aria-hidden className="flex"><ChevronRight className="size-3.5 text-slate-400" /></li>}
            <li className="flex min-w-0 items-center">
              {c.to ? (
                <Link to={c.to} className="flex items-center gap-1 rounded px-0.5 hover:text-navy-600 hover:underline">
                  {i === 0 && <Home className="size-3.5" aria-hidden />}{c.label}
                </Link>
              ) : (
                <span aria-current="page" className="flex max-w-[60vw] items-center gap-1 truncate px-0.5 font-medium text-slate-700 sm:max-w-md">
                  {i === 0 && <Home className="size-3.5 shrink-0" aria-hidden />}<span className="truncate">{c.label}</span>
                </span>
              )}
            </li>
          </Fragment>
        ))}
      </ol>
    </nav>
  );
}
