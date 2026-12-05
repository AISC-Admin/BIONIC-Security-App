import { NextResponse } from 'next/server';
import { sql, ensureSchema } from '@/lib/db';
import { getSession } from '@/lib/auth';

// Liste des sites et des postes actifs, utilisee par le formulaire de
// pointage cote salarie et par les ecrans admin.
export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ erreur: 'Non connecte.' }, { status: 401 });
  }
  await ensureSchema();

  // Salarie connecte : uniquement les sites et postes qui lui sont affectes
  // (s'il n'a aucune affectation d'un type, tous les actifs restent proposes).
  const employeId = session.role === 'employee' ? session.employeeId : null;
  const [sites, postes] = await Promise.all([
    sql`
      SELECT id, nom FROM sites
      WHERE actif = true AND supprime = false
        AND (${employeId}::int IS NULL
             OR NOT EXISTS (SELECT 1 FROM employee_sites WHERE employee_id = ${employeId}::int)
             OR id IN (SELECT site_id FROM employee_sites WHERE employee_id = ${employeId}::int))
      ORDER BY nom;
    `,
    sql`
      SELECT id, nom, taux_horaire FROM postes
      WHERE actif = true AND supprime = false
        AND (${employeId}::int IS NULL
             OR NOT EXISTS (SELECT 1 FROM employee_postes WHERE employee_id = ${employeId}::int)
             OR id IN (SELECT poste_id FROM employee_postes WHERE employee_id = ${employeId}::int))
      ORDER BY nom;
    `
  ]);

  return NextResponse.json({ sites: sites.rows, postes: postes.rows });
}
