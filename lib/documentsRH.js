// Documents administratifs RH (fiches de paie, contrat, certificat de
// travail, attestation France Travail...). Fichiers stockes en PRIVE sur
// Vercel Blob (dossier documents-rh/). Un document est rattache a un compte
// salarie (employee_id) et/ou a une fiche de la Base salaries (profil_id).
// Le salarie voit dans son espace les documents "visibles" de son compte et
// de la fiche Base salaries reliee a son compte.

export const PREFIXE_DOCS = 'documents-rh/';

export const TYPES_DOCUMENTS_RH = [
  'Fiche de paie',
  'Contrat de travail',
  'Avenant au contrat',
  'Certificat de travail',
  'Attestation France Travail (Pole emploi)',
  'Solde de tout compte',
  'Arret maladie / justificatif',
  'Mutuelle / prevoyance',
  'Autre'
];

export const TYPES_FICHIERS_DOCS = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
  'image/heif',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
];

export const TAILLE_MAX_DOC = 15 * 1024 * 1024; // 15 Mo
