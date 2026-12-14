import { NextResponse } from 'next/server';
import { get, del } from '@vercel/blob';
import { sql, ensureSchema } from '@/lib/db';
import { requireAdminSession } from '@/lib/auth';

function nomPropre(nom) {
  return String(nom || 'document').replace(/[^\w.\- ]/g, '_');
}

// GET : ouvre le fichier (responsable connecte uniquement). ?telecharger=1 pour forcer le telechargement.
export async function GET(request, { params }) {
  const session = await requireAdminSession();
  if (!session) return new NextResponse('Acces refuse.', { status: 403 });
  await ensureSchema();
  const { id } = await params;
  const { rows } = await sql`SELECT pathname, nom FROM documents_rh WHERE id = ${id};`;
  if (!rows[0]) return new NextResponse('Document introuvable.', { status: 404 });
  const r = await get(rows[0].pathname, { access: 'private' });
  if (r?.statusCode !== 200) return new NextResponse('Fichier introuvable.', { status: 404 });
  const mode = request.nextUrl.searchParams.get('telecharger') ? 'attachment' : 'inline';
  return new NextResponse(r.stream, {
    headers: {
      'Content-Type': r.blob.contentType,
      'Content-Disposition': `${mode}; filename="${nomPropre(rows[0].nom)}"`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, max-age=300'
    }
  });
}

// PATCH { visible_salarie } : montrer / cacher le document au salarie.
export async function PATCH(request, { params }) {
  const session = await requireAdminSession();
  if (!session) return NextResponse.json({ erreur: 'Acces refuse.' }, { status: 403 });
  await ensureSchema();
  const { id } = await params;
  const b = await request.json().catch(() => ({}));
  await sql`UPDATE documents_rh SET visible_salarie = ${b.visible_salarie !== false} WHERE id = ${id};`;
  return NextResponse.json({ ok: true });
}

// DELETE : supprime le document et son fichier.
export async function DELETE(request, { params }) {
  const session = await requireAdminSession();
  if (!session) return NextResponse.json({ erreur: 'Acces refuse.' }, { status: 403 });
  await ensureSchema();
  const { id } = await params;
  const { rows } = await sql`DELETE FROM documents_rh WHERE id = ${id} RETURNING pathname;`;
  if (rows[0]?.pathname) {
    try {
      await del(rows[0].pathname);
    } catch (e) {
      console.error('Suppression Blob impossible :', e?.message || e);
    }
  }
  return NextResponse.json({ ok: true });
}
