import { NextResponse } from 'next/server';
import { get } from '@vercel/blob';
import { sql, ensureSchema } from '@/lib/db';
import { requireEmployeeSession } from '@/lib/auth';

// GET : ouvre un document RH du salarie connecte (uniquement le sien, et
// uniquement s'il lui est rendu visible).
export async function GET(request, { params }) {
  const session = await requireEmployeeSession();
  if (!session) return new NextResponse('Non connecte.', { status: 401 });
  await ensureSchema();
  const { id } = await params;
  const { rows } = await sql`
    SELECT pathname, nom FROM documents_rh
    WHERE id = ${id} AND visible_salarie = true
      AND (employee_id = ${session.employeeId}
           OR profil_id IN (SELECT id FROM staff_profiles WHERE employee_id = ${session.employeeId}));
  `;
  if (!rows[0]) return new NextResponse('Document introuvable.', { status: 404 });
  const r = await get(rows[0].pathname, { access: 'private' });
  if (r?.statusCode !== 200) return new NextResponse('Fichier introuvable.', { status: 404 });
  const nom = String(rows[0].nom || 'document').replace(/[^\w.\- ]/g, '_');
  return new NextResponse(r.stream, {
    headers: {
      'Content-Type': r.blob.contentType,
      'Content-Disposition': `inline; filename="${nom}"`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=300'
    }
  });
}
