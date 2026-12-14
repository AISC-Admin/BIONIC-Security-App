import { NextResponse } from 'next/server';
import { sql, ensureSchema } from '@/lib/db';
import { requireEmployeeSession } from '@/lib/auth';

// GET : documents RH visibles du salarie connecte (son compte + sa fiche
// Base salaries reliee).
export async function GET() {
  const session = await requireEmployeeSession();
  if (!session) return NextResponse.json({ erreur: 'Non connecte.' }, { status: 401 });
  await ensureSchema();
  const { rows } = await sql`
    SELECT id, type, nom, periode, created_at
    FROM documents_rh
    WHERE visible_salarie = true
      AND (employee_id = ${session.employeeId}
           OR profil_id IN (SELECT id FROM staff_profiles WHERE employee_id = ${session.employeeId}))
    ORDER BY periode DESC NULLS LAST, created_at DESC;
  `;
  return NextResponse.json({ documents: rows });
}
