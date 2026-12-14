import { NextResponse } from 'next/server';
import { sql, ensureSchema } from '@/lib/db';
import { requireAdminSession } from '@/lib/auth';
import { PREFIXE_DOCS, TYPES_DOCUMENTS_RH } from '@/lib/documentsRH';

// GET /api/admin/documents-rh?employee_id=..&profil_id=..
// Documents d'une personne : ceux de son compte salarie ET ceux de sa fiche
// Base salaries (les deux sont relies quand la fiche a ete "passee en salarie").
export async function GET(request) {
  const session = await requireAdminSession();
  if (!session) return NextResponse.json({ erreur: 'Acces refuse.' }, { status: 403 });
  await ensureSchema();
  const p = request.nextUrl.searchParams;
  let employeeId = Number(p.get('employee_id')) || null;
  let profilId = Number(p.get('profil_id')) || null;
  if (!employeeId && !profilId) return NextResponse.json({ erreur: 'Personne non precisee.' }, { status: 400 });

  // Complete le lien compte <-> fiche quand on ne connait que l'un des deux.
  if (profilId && !employeeId) {
    const { rows } = await sql`SELECT employee_id FROM staff_profiles WHERE id = ${profilId};`;
    employeeId = rows[0]?.employee_id || null;
  }
  if (employeeId && !profilId) {
    const { rows } = await sql`SELECT id FROM staff_profiles WHERE employee_id = ${employeeId} LIMIT 1;`;
    profilId = rows[0]?.id || null;
  }

  const { rows } = await sql`
    SELECT id, employee_id, profil_id, type, nom, periode, visible_salarie, created_at
    FROM documents_rh
    WHERE (${employeeId}::int IS NOT NULL AND employee_id = ${employeeId}::int)
       OR (${profilId}::int IS NOT NULL AND profil_id = ${profilId}::int)
    ORDER BY type, periode DESC NULLS LAST, created_at DESC;
  `;
  return NextResponse.json({ documents: rows, employeeId, profilId, types: TYPES_DOCUMENTS_RH });
}

// POST : enregistre un document deja envoye sur Vercel Blob.
// body: { employee_id?, profil_id?, type, nom, pathname, periode?, visible_salarie? }
export async function POST(request) {
  const session = await requireAdminSession();
  if (!session) return NextResponse.json({ erreur: 'Acces refuse.' }, { status: 403 });
  await ensureSchema();
  const b = await request.json().catch(() => ({}));
  const employeeId = Number(b.employee_id) || null;
  const profilId = Number(b.profil_id) || null;
  const type = String(b.type || '').trim();
  const pathname = String(b.pathname || '');
  const periode = /^\d{4}-\d{2}$/.test(b.periode || '') ? b.periode : null;
  if (!employeeId && !profilId) return NextResponse.json({ erreur: 'Personne non precisee.' }, { status: 400 });
  if (!type) return NextResponse.json({ erreur: 'Type de document requis.' }, { status: 400 });
  if (!pathname.startsWith(PREFIXE_DOCS) || pathname.includes('..')) {
    return NextResponse.json({ erreur: 'Fichier invalide.' }, { status: 400 });
  }
  const { rows } = await sql`
    INSERT INTO documents_rh (employee_id, profil_id, type, nom, pathname, periode, visible_salarie)
    VALUES (${employeeId}, ${profilId}, ${type}, ${b.nom ? String(b.nom).slice(0, 200) : null}, ${pathname},
            ${periode}, ${b.visible_salarie === false ? false : true})
    RETURNING id;
  `;
  return NextResponse.json({ id: rows[0].id });
}
