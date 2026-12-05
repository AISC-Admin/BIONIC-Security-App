import { NextResponse } from 'next/server';
import { sql, ensureSchema } from '@/lib/db';
import { requireAdminSession } from '@/lib/auth';

// PUT /api/admin/employees/[id]/affectations   body: { siteIds: [..], posteIds: [..] }
// Remplace les sites et postes affectes au salarie. Ce sont les seuls qu'il
// pourra choisir en pointant. Une liste vide = aucune restriction (tous les
// sites / postes actifs restent proposes).
export async function PUT(request, { params }) {
  const session = await requireAdminSession();
  if (!session) return NextResponse.json({ erreur: 'Acces refuse.' }, { status: 403 });
  await ensureSchema();
  const { id } = await params;
  const body = await request.json().catch(() => ({}));
  const nettoyer = (liste) =>
    [...new Set((Array.isArray(liste) ? liste : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  const siteIds = nettoyer(body.siteIds);
  const posteIds = nettoyer(body.posteIds);

  const { rows } = await sql`SELECT id FROM employees WHERE id = ${id};`;
  if (!rows[0]) return NextResponse.json({ erreur: 'Salarie introuvable.' }, { status: 404 });

  await sql`DELETE FROM employee_sites WHERE employee_id = ${id};`;
  await sql`DELETE FROM employee_postes WHERE employee_id = ${id};`;
  if (siteIds.length) {
    await sql`
      INSERT INTO employee_sites (employee_id, site_id)
      SELECT ${id}, s.id FROM sites s
      WHERE s.id IN (SELECT (json_array_elements_text(${JSON.stringify(siteIds)}::json))::int)
      ON CONFLICT DO NOTHING;
    `;
  }
  if (posteIds.length) {
    await sql`
      INSERT INTO employee_postes (employee_id, poste_id)
      SELECT ${id}, p.id FROM postes p
      WHERE p.id IN (SELECT (json_array_elements_text(${JSON.stringify(posteIds)}::json))::int)
      ON CONFLICT DO NOTHING;
    `;
  }
  return NextResponse.json({ ok: true, siteIds, posteIds });
}
