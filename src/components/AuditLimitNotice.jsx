import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../supabaseClient';
import { AUDIT_LIMIT, auditStatus } from '../lib/auditArchive';

// تنبيه في الرئيسية لما سجل النشاط يوصل الحد (١٠٠٠٠). مبيظهرش قبل كده.
export default function AuditLimitNotice() {
  const [count, setCount] = useState(null);
  useEffect(() => {
    let active = true;
    supabase.from('admin_audit_log').select('id', { count: 'exact', head: true }).then(({ count: c, error }) => {
      if (active && !error) setCount(c ?? 0);
    });
    return () => { active = false; };
  }, []);
  if (count === null || auditStatus(count).level !== 'full') return null;
  return (
    <Link to="/audit-log" className="block bg-coral/10 border border-coral/40 rounded-xl p-3 mb-5 text-sm text-coral-dark font-semibold hover:bg-coral/15">
      سجل النشاط وصل {count.toLocaleString('en-US')} سجل (الحد {AUDIT_LIMIT.toLocaleString('en-US')}). صدّره وصفّره من هنا ←
    </Link>
  );
}
