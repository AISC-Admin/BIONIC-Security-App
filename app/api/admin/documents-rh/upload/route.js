import { NextResponse } from 'next/server';
import { handleUpload } from '@vercel/blob/client';
import { requireAdminSession } from '@/lib/auth';
import { PREFIXE_DOCS, TYPES_FICHIERS_DOCS, TAILLE_MAX_DOC } from '@/lib/documentsRH';

// Jeton d'envoi direct navigateur -> Vercel Blob (store prive) pour les
// documents RH, delivre uniquement au responsable connecte.
export async function POST(request) {
  const body = await request.json();
  try {
    const jsonResponse = await handleUpload({
      body,
      request,
      onBeforeGenerateToken: async (pathname) => {
        const session = await requireAdminSession();
        if (!session) throw new Error('Acces refuse.');
        if (!pathname.startsWith(PREFIXE_DOCS) || pathname.includes('..')) throw new Error('Chemin non autorise.');
        return { allowedContentTypes: TYPES_FICHIERS_DOCS, maximumSizeInBytes: TAILLE_MAX_DOC, addRandomSuffix: true };
      }
    });
    return NextResponse.json(jsonResponse);
  } catch (error) {
    return NextResponse.json({ erreur: error.message }, { status: 400 });
  }
}
