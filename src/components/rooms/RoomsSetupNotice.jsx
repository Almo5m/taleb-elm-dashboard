// بيظهر لما جداول أو دوال الغرف لسه مش موجودة على السيرفر
export default function RoomsSetupNotice() {
  return (
    <div className="card p-6 max-w-xl">
      <p className="font-messiri font-bold mb-1">قسم الغرف لسه مش جاهز على السيرفر</p>
      <p className="text-sm text-muted">
        شغّل <span className="font-mono" dir="ltr">supabase_rooms_v1.sql</span> في Supabase SQL Editor (في مشروع التطبيق نفسه)، وبعدين ارجع هنا وحدّث الصفحة.
      </p>
    </div>
  );
}
