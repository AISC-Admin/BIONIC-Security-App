import { neon } from '@neondatabase/serverless';

// DATABASE_URL est la variable posee automatiquement par l'integration
// Neon de Vercel (POSTGRES_URL reste dispo pour compatibilite avec
// d'anciens templates : on la prend en repli). La connexion est creee au
// premier usage reel (jamais au chargement du module) pour que `next build`
// reussisse meme avant que la base ne soit branchee au projet.
let sqlClient = null;

function getSql() {
  if (sqlClient) return sqlClient;
  const connectionString = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!connectionString) {
    throw new Error(
      "Aucune base de donnees connectee : ajoutez l'integration Neon a ce projet Vercel (onglet Storage) puis redeployez."
    );
  }
  // fullResults: true fait que chaque appel `sql\`...\`` renvoie
  // { rows, rowCount, ... } au lieu d'un simple tableau, ce qui garde le
  // meme usage que sur les autres clients Postgres (const { rows } = ...).
  sqlClient = neon(connectionString, { fullResults: true });
  return sqlClient;
}

// Proxy tagged-template : permet de continuer a ecrire `sql\`...\`` partout
// dans le code comme avec un client classique, tout en initialisant la
// vraie connexion seulement a ce moment-la.
export function sql(strings, ...values) {
  return getSql()(strings, ...values);
}

// Cree les tables si elles n'existent pas encore. Appelee au debut de
// chaque route API : sans etat serveur persistant (Vercel est serverless),
// c'est la facon la plus simple de garantir que le schema existe, sans
// etape d'installation manuelle a faire dans la console Postgres.
let schemaReady = false;

export async function ensureSchema() {
  if (schemaReady) return;

  await sql`
    CREATE TABLE IF NOT EXISTS employees (
      id SERIAL PRIMARY KEY,
      nom TEXT NOT NULL,
      prenom TEXT,
      code_hash TEXT NOT NULL,
      taux_horaire NUMERIC(10,2),
      actif BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `;
  // Ajoute la colonne si la table existait deja avant cette fonctionnalite
  // (deploiement existant qui se met a jour).
  await sql`ALTER TABLE employees ADD COLUMN IF NOT EXISTS taux_horaire NUMERIC(10,2);`;

  // Carte professionnelle CNAPS (agents de securite) : numero (NUB, Numero
  // de Beneficiaire Unique a 7 chiffres) et date d'expiration. Il n'existe
  // pas d'API publique du CNAPS pour verifier automatiquement une carte (a
  // ce jour, seul un formulaire web existe sur leur "Espace de consultation
  // des titres") : la validite est donc deduite de la date d'expiration
  // saisie par le responsable, apres verification manuelle sur ce site.
  await sql`ALTER TABLE employees ADD COLUMN IF NOT EXISTS carte_pro_numero TEXT;`;
  await sql`ALTER TABLE employees ADD COLUMN IF NOT EXISTS carte_pro_expiration DATE;`;
  // Date a laquelle le responsable a enregistre avoir verifie la carte sur
  // le site du CNAPS (trace de controle, distincte de la date d'expiration
  // du titre lui-meme).
  await sql`ALTER TABLE employees ADD COLUMN IF NOT EXISTS carte_pro_date_verification DATE;`;

  // Dates d'entree / de sortie du salarie dans la societe.
  await sql`ALTER TABLE employees ADD COLUMN IF NOT EXISTS date_entree DATE;`;
  await sql`ALTER TABLE employees ADD COLUMN IF NOT EXISTS date_sortie DATE;`;

  // Carte d'agent (badge professionnel imprimable) : fonction affichee sur
  // la carte, date de naissance, matricule interne (auto-suggere si vide,
  // voir components/CarteAgent.js), et la photo elle-meme. La photo est
  // stockee en base64 (data URL) directement en base : elle est redimensionnee
  // et compressee cote navigateur avant l'envoi (voir admin/page.js) pour
  // rester legere, ce qui evite d'avoir a brancher un service de stockage
  // de fichiers externe.
  await sql`ALTER TABLE employees ADD COLUMN IF NOT EXISTS fonction TEXT;`;
  await sql`ALTER TABLE employees ADD COLUMN IF NOT EXISTS date_naissance DATE;`;
  await sql`ALTER TABLE employees ADD COLUMN IF NOT EXISTS matricule TEXT;`;
  await sql`ALTER TABLE employees ADD COLUMN IF NOT EXISTS photo_data TEXT;`;

  await sql`
    CREATE TABLE IF NOT EXISTS sites (
      id SERIAL PRIMARY KEY,
      nom TEXT NOT NULL UNIQUE,
      actif BOOLEAN NOT NULL DEFAULT true
    );
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS postes (
      id SERIAL PRIMARY KEY,
      nom TEXT NOT NULL UNIQUE,
      taux_horaire NUMERIC(10,2) NOT NULL,
      actif BOOLEAN NOT NULL DEFAULT true
    );
  `;

  await sql`
    CREATE TABLE IF NOT EXISTS shifts (
      id SERIAL PRIMARY KEY,
      employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      site_id INTEGER NOT NULL REFERENCES sites(id),
      poste_id INTEGER NOT NULL REFERENCES postes(id),
      shift_date DATE NOT NULL,
      heure_debut TEXT NOT NULL,
      heure_fin TEXT NOT NULL,
      duree_heures NUMERIC(6,2) NOT NULL,
      taux_horaire NUMERIC(10,2) NOT NULL,
      montant NUMERIC(10,2) NOT NULL,
      valide BOOLEAN NOT NULL DEFAULT false,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `;

  // Trace le fait qu'un responsable a corrige les horaires initialement
  // declares par le salarie (voir PATCH /api/admin/shifts/[id]) : affiche
  // au responsable comme au salarie un statut "Modifie" distinct de
  // "Validee"/"En attente", pour que la correction ne passe pas inapercue.
  await sql`ALTER TABLE shifts ADD COLUMN IF NOT EXISTS modifie_par_manager BOOLEAN NOT NULL DEFAULT false;`;
  await sql`ALTER TABLE shifts ADD COLUMN IF NOT EXISTS modifie_le TIMESTAMPTZ;`;

  // Suppression "douce" des sites/postes deja utilises par des vacations ou
  // un planning : la ligne est gardee (l'historique et les exports y font
  // reference) mais masquee partout dans l'application.
  await sql`ALTER TABLE sites ADD COLUMN IF NOT EXISTS supprime BOOLEAN NOT NULL DEFAULT false;`;
  await sql`ALTER TABLE postes ADD COLUMN IF NOT EXISTS supprime BOOLEAN NOT NULL DEFAULT false;`;

  await sql`CREATE INDEX IF NOT EXISTS idx_shifts_employee ON shifts(employee_id);`;
  await sql`CREATE INDEX IF NOT EXISTS idx_shifts_date ON shifts(shift_date);`;

  // Planning previsionnel envoye par le responsable : des creneaux prevus
  // (pas encore travailles) que le salarie consulte en lecture seule depuis
  // son espace. Distinct de `shifts`, qui sont les heures reellement
  // pointees par le salarie apres coup.
  await sql`
    CREATE TABLE IF NOT EXISTS planning_entries (
      id SERIAL PRIMARY KEY,
      employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      site_id INTEGER NOT NULL REFERENCES sites(id),
      poste_id INTEGER REFERENCES postes(id),
      planning_date DATE NOT NULL,
      heure_debut TEXT NOT NULL,
      heure_fin TEXT NOT NULL,
      note TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `;
  await sql`CREATE INDEX IF NOT EXISTS idx_planning_employee ON planning_entries(employee_id);`;
  await sql`CREATE INDEX IF NOT EXISTS idx_planning_date ON planning_entries(planning_date);`;

  // Planning site (besoins du marche) : creneaux de travail prevus sur un
  // site, d'abord "a pourvoir", puis attribues a un agent. L'attribution
  // n'est pas stockee ici : c'est la ligne planning_entries qui porte
  // site_slot_id qui fait foi. Ainsi, attribuer un agent = lui creer
  // automatiquement ce creneau dans son planning ; et si le creneau est
  // efface de son planning, il redevient "a pourvoir" cote site.
  await sql`
    CREATE TABLE IF NOT EXISTS site_slots (
      id SERIAL PRIMARY KEY,
      site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
      poste_id INTEGER REFERENCES postes(id) ON DELETE SET NULL,
      slot_date DATE NOT NULL,
      heure_debut TEXT NOT NULL,
      heure_fin TEXT NOT NULL,
      note TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `;
  await sql`CREATE INDEX IF NOT EXISTS idx_site_slots_site_date ON site_slots(site_id, slot_date);`;
  // Lot de creation (tous les creneaux crees en une fois) et jour d'origine
  // de la vacation : permettent de supprimer "toute la vacation" d'un coup.
  await sql`ALTER TABLE site_slots ADD COLUMN IF NOT EXISTS lot_id TEXT;`;
  await sql`ALTER TABLE site_slots ADD COLUMN IF NOT EXISTS lot_origine DATE;`;
  await sql`CREATE INDEX IF NOT EXISTS idx_site_slots_lot ON site_slots(lot_id);`;
  await sql`ALTER TABLE planning_entries ADD COLUMN IF NOT EXISTS site_slot_id INTEGER REFERENCES site_slots(id) ON DELETE CASCADE;`;
  // Vacation creee a partir d'un creneau du planning ("marquer comme
  // effectue") : evite de compter deux fois le meme creneau.
  await sql`ALTER TABLE shifts ADD COLUMN IF NOT EXISTS planning_entry_id INTEGER REFERENCES planning_entries(id) ON DELETE SET NULL;`;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_shifts_planning_entry ON shifts(planning_entry_id) WHERE planning_entry_id IS NOT NULL;`;
  await sql`CREATE UNIQUE INDEX IF NOT EXISTS idx_planning_site_slot ON planning_entries(site_slot_id) WHERE site_slot_id IS NOT NULL;`;

  // Base salaries (vivier de profils) : fiches independantes des comptes de
  // pointage (pas de code de connexion). La photo et le CV sont stockes
  // dans un store Vercel Blob PRIVE : on ne garde ici que leur chemin
  // (pathname), et les fichiers ne sont servis qu'au responsable connecte
  // via /api/admin/base-salaries/fichier.
  await sql`
    CREATE TABLE IF NOT EXISTS staff_profiles (
      id SERIAL PRIMARY KEY,
      nom TEXT NOT NULL,
      prenom TEXT,
      date_naissance DATE,
      telephone TEXT,
      email TEXT,
      carte_pro_numero TEXT,
      taille_cm INTEGER,
      poids_kg NUMERIC(5,1),
      ville TEXT,
      pays TEXT,
      taux_horaire NUMERIC(10,2),
      poste TEXT,
      dispo_ete BOOLEAN NOT NULL DEFAULT false,
      dispo_hiver BOOLEAN NOT NULL DEFAULT false,
      photo_pathname TEXT,
      cv_pathname TEXT,
      cv_nom_fichier TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `;
  await sql`CREATE INDEX IF NOT EXISTS idx_staff_profiles_nom ON staff_profiles(nom);`;
  // Numero de securite sociale (ajoute apres la creation de la table).
  await sql`ALTER TABLE staff_profiles ADD COLUMN IF NOT EXISTS num_secu TEXT;`;
  // Salarie effectif (compte de pointage) cree a partir de cette fiche.
  await sql`ALTER TABLE staff_profiles ADD COLUMN IF NOT EXISTS employee_id INTEGER REFERENCES employees(id) ON DELETE SET NULL;`;
  // Coordonnees bancaires et passeport (fichier dans Vercel Blob prive).
  await sql`ALTER TABLE staff_profiles ADD COLUMN IF NOT EXISTS iban TEXT;`;
  await sql`ALTER TABLE staff_profiles ADD COLUMN IF NOT EXISTS bic TEXT;`;
  await sql`ALTER TABLE staff_profiles ADD COLUMN IF NOT EXISTS passeport_pathname TEXT;`;
  await sql`ALTER TABLE staff_profiles ADD COLUMN IF NOT EXISTS passeport_nom_fichier TEXT;`;

  // Affectations d'un salarie : sites et postes qu'il peut choisir en
  // pointant. Aucune ligne pour un salarie = pas de restriction (tous les
  // sites / postes actifs lui sont proposes).
  await sql`
    CREATE TABLE IF NOT EXISTS employee_sites (
      employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      site_id INTEGER NOT NULL REFERENCES sites(id) ON DELETE CASCADE,
      PRIMARY KEY (employee_id, site_id)
    );
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS employee_postes (
      employee_id INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
      poste_id INTEGER NOT NULL REFERENCES postes(id) ON DELETE CASCADE,
      PRIMARY KEY (employee_id, poste_id)
    );
  `;

  // Documents administratifs RH (voir lib/documentsRH.js).
  await sql`
    CREATE TABLE IF NOT EXISTS documents_rh (
      id SERIAL PRIMARY KEY,
      employee_id INTEGER REFERENCES employees(id) ON DELETE CASCADE,
      profil_id INTEGER REFERENCES staff_profiles(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      nom TEXT,
      pathname TEXT NOT NULL,
      periode TEXT,
      visible_salarie BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
  `;
  await sql`CREATE INDEX IF NOT EXISTS idx_documents_rh_employee ON documents_rh(employee_id);`;
  await sql`CREATE INDEX IF NOT EXISTS idx_documents_rh_profil ON documents_rh(profil_id);`;

  schemaReady = true;
}

// Duree en heures entre deux horaires "HH:MM". Gere les vacations de nuit
// (heure de fin plus petite que l'heure de debut => on ajoute 24h).
export function calculerDureeHeures(heureDebut, heureFin) {
  const [h1, m1] = heureDebut.split(':').map(Number);
  const [h2, m2] = heureFin.split(':').map(Number);
  let minutes = (h2 * 60 + m2) - (h1 * 60 + m1);
  if (minutes <= 0) minutes += 24 * 60;
  return Math.round((minutes / 60) * 100) / 100;
}
