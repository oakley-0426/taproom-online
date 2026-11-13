import './supplier-internal.css';
/** Internal navigation only. Never render this component in the supplier portal. */
export default function SupplierInternalLinks(){return <nav className="supplier-internal-links" aria-label="供应商内部办理"><a href="/supplier-accounts">供应商账号管理</a><a href="/supplier-submissions">供应商资料审核</a></nav>;}
