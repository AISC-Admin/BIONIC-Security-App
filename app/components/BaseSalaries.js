'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { upload } from '@vercel/blob/client';
import { DocumentsRH } from './DocumentsRH';

// Onglet "Base salaries" de l'espace responsable : vivier de profils
// (photo, CV, passeport, IBAN, coordonnees, mensurations, disponibilites saisonnieres),
// independant des comptes de pointage. Photo et CV sont envoyes
// directement du navigateur vers le store Vercel Blob prive.

const URL_UPLOAD = '/api/admin/base-salaries/upload';

// Documents joints a une fiche (meme fonctionnement pour chacun).
const DOCUMENTS = [
  {
    cle: 'cv',
    dossier: 'cv',
    libelle: 'CV',
    aide: 'PDF ou Word, 10 Mo max.',
    accept:
      '.pdf,.doc,.docx,application/pdf,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  },
  {
    cle: 'passeport',
    dossier: 'passeports',
    libelle: 'Passeport',
    aide: 'PDF ou photo, 10 Mo max.',
    accept: '.pdf,.jpg,.jpeg,.png,.webp,.heic,application/pdf,image/*'
  }
];

function formatIban(iban) {
  return (iban || '').replace(/\s+/g, '').toUpperCase().replace(/(.{4})/g, '$1 ').trim();
}

function ficheVide() {
  return {
    nom: '',
    prenom: '',
    date_naissance: '',
    telephone: '',
    email: '',
    carte_pro_numero: '',
    num_secu: '',
    iban: '',
    bic: '',
    taille_cm: '',
    poids_kg: '',
    ville: '',
    pays: 'France',
    taux_horaire: '',
    poste: '',
    dispo_ete: false,
    dispo_hiver: false,
    photo_pathname: null,
    cv_pathname: null,
    cv_nom_fichier: null,
    passeport_pathname: null,
    passeport_nom_fichier: null
  };
}

function urlFichier(pathname, options = {}) {
  const p = new URLSearchParams({ pathname });
  if (options.telecharger) p.set('telecharger', '1');
  if (options.nom) p.set('nom', options.nom);
  return `/api/admin/base-salaries/fichier?${p.toString()}`;
}

function calculerAge(iso) {
  if (!iso) return null;
  const [a, m, j] = iso.split('-').map(Number);
  const auj = new Date();
  let age = auj.getFullYear() - a;
  if (auj.getMonth() + 1 < m || (auj.getMonth() + 1 === m && auj.getDate() < j)) age -= 1;
  return age;
}

function formatDateFr(iso) {
  if (!iso) return '';
  const [a, m, j] = String(iso).slice(0, 10).split('-');
  return `${j}/${m}/${a}`;
}

function formatEuros(valeur) {
  return new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(Number(valeur) || 0);
}

function nomFichierPropre(nom) {
  return (nom || 'fichier')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\w.\-]+/g, '_')
    .slice(-80);
}

// Recadre la photo en portrait 4:5 (600x750) et la compresse en JPEG
// avant l'envoi : fichiers legers et affichage homogene dans la liste.
function preparerPhoto(fichier) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(fichier);
    const img = new window.Image();
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('image invalide'));
    };
    img.onload = () => {
      const cibleL = 600;
      const cibleH = 750;
      const canvas = document.createElement('canvas');
      canvas.width = cibleL;
      canvas.height = cibleH;
      const ctx = canvas.getContext('2d');
      const ratioCible = cibleL / cibleH;
      const ratioSource = img.width / img.height;
      let sx = 0;
      let sy = 0;
      let sl = img.width;
      let sh = img.height;
      if (ratioSource > ratioCible) {
        sl = sh * ratioCible;
        sx = (img.width - sl) / 2;
      } else {
        sh = sl / ratioCible;
        sy = (img.height - sh) / 2;
      }
      ctx.drawImage(img, sx, sy, sl, sh, 0, 0, cibleL, cibleH);
      URL.revokeObjectURL(url);
      canvas.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('compression impossible'))),
        'image/jpeg',
        0.85
      );
    };
    img.src = url;
  });
}

export function BaseSalaries({ postes = [], onEmbauche }) {
  const [profils, setProfils] = useState([]);
  const [chargement, setChargement] = useState(true);
  const [recherche, setRecherche] = useState('');
  const [filtreDispo, setFiltreDispo] = useState('');
  const [filtrePoste, setFiltrePoste] = useState('');

  const [formOuvert, setFormOuvert] = useState(false);
  const [editionId, setEditionId] = useState(null);
  const [fiche, setFiche] = useState(ficheVide());
  const [photoNouvelle, setPhotoNouvelle] = useState(null); // Blob JPEG
  const [photoApercu, setPhotoApercu] = useState(null); // object URL
  const [docsNouveaux, setDocsNouveaux] = useState({}); // { cv: File, passeport: File }
  const [enregistrement, setEnregistrement] = useState(false);
  const [etape, setEtape] = useState('');
  const [erreur, setErreur] = useState('');
  const [message, setMessage] = useState('');
  // Passage d'une fiche en salarie effectif (compte de pointage).
  const [embauche, setEmbauche] = useState(null); // { id, code, dateEntree, taux }
  const [embaucheEnCours, setEmbaucheEnCours] = useState(false);
  const [embaucheErreur, setEmbaucheErreur] = useState('');
  const [docsOuvert, setDocsOuvert] = useState(null); // fiche dont le panneau Documents est ouvert
  const inputPhoto = useRef(null);
  const inputsDocs = useRef({});

  const charger = useCallback(async () => {
    const res = await fetch('/api/admin/base-salaries');
    if (res.ok) setProfils((await res.json()).profils);
    setChargement(false);
  }, []);

  useEffect(() => {
    charger();
  }, [charger]);

  useEffect(() => {
    return () => {
      if (photoApercu) URL.revokeObjectURL(photoApercu);
    };
  }, [photoApercu]);

  const postesConnus = useMemo(() => {
    const noms = new Set(postes.map((p) => p.nom));
    profils.forEach((p) => p.poste && noms.add(p.poste));
    return [...noms].sort((a, b) => a.localeCompare(b, 'fr'));
  }, [postes, profils]);

  const profilsFiltres = useMemo(() => {
    const q = recherche.trim().toLowerCase();
    return profils.filter((p) => {
      if (filtreDispo === 'ete' && !p.dispo_ete) return false;
      if (filtreDispo === 'hiver' && !p.dispo_hiver) return false;
      if (filtreDispo === 'les-deux' && !(p.dispo_ete && p.dispo_hiver)) return false;
      if (filtrePoste && p.poste !== filtrePoste) return false;
      if (!q) return true;
      return [p.nom, p.prenom, p.ville, p.pays, p.email, p.telephone, p.carte_pro_numero, p.num_secu, p.poste]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
    });
  }, [profils, recherche, filtreDispo, filtrePoste]);

  function reinitialiserFichiers() {
    setPhotoNouvelle(null);
    setPhotoApercu(null);
    setDocsNouveaux({});
    if (inputPhoto.current) inputPhoto.current.value = '';
    Object.values(inputsDocs.current).forEach((el) => el && (el.value = ''));
  }

  function ouvrirNouvelle() {
    setEditionId(null);
    setFiche(ficheVide());
    reinitialiserFichiers();
    setErreur('');
    setMessage('');
    setFormOuvert(true);
  }

  function ouvrirEdition(p) {
    setEditionId(p.id);
    setFiche({
      ...ficheVide(),
      ...Object.fromEntries(Object.entries(p).map(([k, v]) => [k, v ?? ''])),
      dispo_ete: Boolean(p.dispo_ete),
      dispo_hiver: Boolean(p.dispo_hiver),
      photo_pathname: p.photo_pathname || null,
      cv_pathname: p.cv_pathname || null,
      cv_nom_fichier: p.cv_nom_fichier || null,
      passeport_pathname: p.passeport_pathname || null,
      passeport_nom_fichier: p.passeport_nom_fichier || null,
      iban: formatIban(p.iban)
    });
    reinitialiserFichiers();
    setErreur('');
    setMessage('');
    setFormOuvert(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function fermerForm() {
    setFormOuvert(false);
    setEditionId(null);
    reinitialiserFichiers();
    setErreur('');
  }

  function maj(champ, valeur) {
    setFiche((f) => ({ ...f, [champ]: valeur }));
  }

  async function choisirPhoto(fichier) {
    if (!fichier) return;
    try {
      const blob = await preparerPhoto(fichier);
      setPhotoNouvelle(blob);
      setPhotoApercu(URL.createObjectURL(blob));
    } catch {
      setErreur("Impossible de lire cette image, essayez un autre fichier (JPEG ou PNG).");
    }
  }

  function retirerPhoto() {
    setPhotoNouvelle(null);
    setPhotoApercu(null);
    if (inputPhoto.current) inputPhoto.current.value = '';
    maj('photo_pathname', null);
  }

  function choisirDocument(doc, fichier) {
    if (!fichier) return;
    if (fichier.size > 10 * 1024 * 1024) {
      setErreur(`Le fichier ${doc.libelle} depasse 10 Mo.`);
      if (inputsDocs.current[doc.cle]) inputsDocs.current[doc.cle].value = '';
      return;
    }
    setErreur('');
    setDocsNouveaux((d) => ({ ...d, [doc.cle]: fichier }));
  }

  function retirerDocument(doc) {
    setDocsNouveaux((d) => ({ ...d, [doc.cle]: null }));
    if (inputsDocs.current[doc.cle]) inputsDocs.current[doc.cle].value = '';
    setFiche((f) => ({ ...f, [`${doc.cle}_pathname`]: null, [`${doc.cle}_nom_fichier`]: null }));
  }

  async function enregistrer(e) {
    e.preventDefault();
    setErreur('');
    setMessage('');
    setEnregistrement(true);
    try {
      const corps = { ...fiche };
      const base = nomFichierPropre(`${fiche.nom}-${fiche.prenom || ''}`);

      if (photoNouvelle) {
        setEtape('Envoi de la photo...');
        const res = await upload(`base-salaries/photos/${base}.jpg`, photoNouvelle, {
          access: 'private',
          handleUploadUrl: URL_UPLOAD,
          contentType: 'image/jpeg'
        });
        corps.photo_pathname = res.pathname;
      }
      for (const doc of DOCUMENTS) {
        const fichier = docsNouveaux[doc.cle];
        if (!fichier) continue;
        setEtape(`Envoi : ${doc.libelle}...`);
        const ext = (fichier.name.split('.').pop() || 'pdf').toLowerCase();
        const res = await upload(`base-salaries/${doc.dossier}/${base}.${ext}`, fichier, {
          access: 'private',
          handleUploadUrl: URL_UPLOAD,
          contentType: fichier.type || undefined
        });
        corps[`${doc.cle}_pathname`] = res.pathname;
        corps[`${doc.cle}_nom_fichier`] = fichier.name;
      }

      setEtape('Enregistrement de la fiche...');
      const res = await fetch(
        editionId ? `/api/admin/base-salaries/${editionId}` : '/api/admin/base-salaries',
        {
          method: editionId ? 'PUT' : 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(corps)
        }
      );
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        setErreur(data.erreur || "Enregistrement impossible.");
        return;
      }
      setMessage(editionId ? 'Fiche mise a jour.' : 'Fiche ajoutee a la base.');
      fermerForm();
      charger();
    } catch (err) {
      setErreur(
        `Envoi du fichier impossible : ${err?.message || err}. Verifiez que le store Vercel Blob (prive) est bien connecte au projet.`
      );
    } finally {
      setEnregistrement(false);
      setEtape('');
    }
  }

  function ouvrirEmbauche(p) {
    const d = new Date();
    const auj = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    setEmbaucheErreur('');
    setEmbauche({ id: p.id, code: '', dateEntree: auj, taux: p.taux_horaire != null ? String(Number(p.taux_horaire)) : '' });
  }

  async function confirmerEmbauche(p, lierExistant = false) {
    setEmbaucheErreur('');
    if (!lierExistant && embauche.code.trim().length < 4) {
      setEmbaucheErreur('Choisissez un code de connexion (4 caracteres minimum).');
      return;
    }
    setEmbaucheEnCours(true);
    try {
      const res = await fetch(`/api/admin/base-salaries/${p.id}/embaucher`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: embauche.code,
          dateEntree: embauche.dateEntree,
          tauxHoraire: embauche.taux,
          lierExistant
        })
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 409 && data.existant) {
        if (window.confirm(`${data.erreur}\n\nRattacher cette fiche a ce salarie existant (sans creer de doublon) ?`)) {
          await confirmerEmbauche(p, true);
        }
        return;
      }
      if (!res.ok) {
        setEmbaucheErreur(data.erreur || 'Operation impossible.');
        return;
      }
      const libelle = p.prenom ? `${p.prenom} ${p.nom}` : p.nom;
      setMessage(
        data.lie
          ? `${libelle} est rattache(e) au salarie existant.`
          : `${libelle} est maintenant salarie(e) : il/elle se connecte avec le nom "${p.nom}" et le code choisi.`
      );
      setEmbauche(null);
      charger();
      onEmbauche?.();
    } finally {
      setEmbaucheEnCours(false);
    }
  }

  async function supprimer(p) {
    const libelle = p.prenom ? `${p.prenom} ${p.nom}` : p.nom;
    if (!window.confirm(`Supprimer definitivement la fiche de ${libelle} (avec sa photo, son CV et son passeport) ?`)) return;
    await fetch(`/api/admin/base-salaries/${p.id}`, { method: 'DELETE' });
    if (editionId === p.id) fermerForm();
    charger();
  }

  const apercuPhoto = photoApercu || (fiche.photo_pathname ? urlFichier(fiche.photo_pathname) : null);
  const nbEte = profils.filter((p) => p.dispo_ete).length;
  const nbHiver = profils.filter((p) => p.dispo_hiver).length;

  return (
    <>
      <div className="stat-grid">
        <div className="stat">
          <div className="stat-label">Fiches</div>
          <div className="stat-value">{profils.length}</div>
        </div>
        <div className="stat">
          <div className="stat-label">Disponibles ete</div>
          <div className="stat-value">{nbEte}</div>
        </div>
        <div className="stat">
          <div className="stat-label">Disponibles hiver</div>
          <div className="stat-value">{nbHiver}</div>
        </div>
      </div>

      {message && <div className="alert alert-success">{message}</div>}

      {formOuvert && (
        <div className="card">
          <div className="flex-between" style={{ marginBottom: 14 }}>
            <div className="card-title" style={{ margin: 0 }}>
              {editionId ? 'Modifier la fiche' : 'Nouvelle fiche'}
            </div>
            <button className="btn btn-ghost btn-sm" type="button" onClick={fermerForm}>
              Fermer
            </button>
          </div>
          {erreur && <div className="alert alert-error">{erreur}</div>}

          <form onSubmit={enregistrer}>
            <div className="bs-form-top">
              <div className="bs-photo-edit">
                <div className="bs-photo bs-photo-grande">
                  {apercuPhoto ? <img src={apercuPhoto} alt="" /> : <span>Photo</span>}
                </div>
                <input
                  ref={inputPhoto}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  style={{ display: 'none' }}
                  onChange={(e) => choisirPhoto(e.target.files?.[0])}
                />
                <button className="btn btn-secondary btn-sm" type="button" onClick={() => inputPhoto.current?.click()}>
                  {apercuPhoto ? 'Changer' : 'Ajouter une photo'}
                </button>
                {apercuPhoto && (
                  <button className="btn btn-ghost btn-sm" type="button" onClick={retirerPhoto}>
                    Retirer
                  </button>
                )}
              </div>

              <div style={{ flex: 1, minWidth: 0 }}>
                <div className="row">
                  <div className="field">
                    <label>Nom *</label>
                    <input type="text" value={fiche.nom} onChange={(e) => maj('nom', e.target.value)} required />
                  </div>
                  <div className="field">
                    <label>Prenom</label>
                    <input type="text" value={fiche.prenom} onChange={(e) => maj('prenom', e.target.value)} />
                  </div>
                </div>
                <div className="row">
                  <div className="field">
                    <label>Date de naissance</label>
                    <input
                      type="date"
                      value={fiche.date_naissance}
                      onChange={(e) => maj('date_naissance', e.target.value)}
                    />
                  </div>
                  <div className="field">
                    <label>N° carte pro</label>
                    <input
                      type="text"
                      value={fiche.carte_pro_numero}
                      onChange={(e) => maj('carte_pro_numero', e.target.value)}
                    />
                  </div>
                </div>
                <div className="row">
                  <div className="field">
                    <label>Telephone</label>
                    <input type="tel" value={fiche.telephone} onChange={(e) => maj('telephone', e.target.value)} />
                  </div>
                  <div className="field">
                    <label>Email</label>
                    <input type="email" value={fiche.email} onChange={(e) => maj('email', e.target.value)} />
                  </div>
                </div>
                <div className="row">
                  <div className="field">
                    <label>N° de securite sociale</label>
                    <input
                      type="text"
                      inputMode="numeric"
                      placeholder="Ex. 1 88 02 83 137 042 17"
                      value={fiche.num_secu}
                      onChange={(e) => maj('num_secu', e.target.value)}
                    />
                  </div>
                  <div className="field bs-vide" />
                </div>
              </div>
            </div>

            <div className="row">
              <div className="field" style={{ flex: 2 }}>
                <label>IBAN</label>
                <input
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="Ex. FR76 3000 6000 0112 3456 7890 189"
                  value={fiche.iban}
                  onChange={(e) => maj('iban', e.target.value.toUpperCase())}
                  onBlur={(e) => maj('iban', formatIban(e.target.value))}
                />
              </div>
              <div className="field">
                <label>BIC / SWIFT</label>
                <input
                  type="text"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="Ex. BNPAFRPPXXX"
                  value={fiche.bic}
                  onChange={(e) => maj('bic', e.target.value.toUpperCase())}
                />
              </div>
            </div>

            <div className="row">
              <div className="field">
                <label>Ville</label>
                <input type="text" value={fiche.ville} onChange={(e) => maj('ville', e.target.value)} />
              </div>
              <div className="field">
                <label>Pays</label>
                <input type="text" value={fiche.pays} onChange={(e) => maj('pays', e.target.value)} />
              </div>
              <div className="field">
                <label>Taille (cm)</label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={fiche.taille_cm}
                  onChange={(e) => maj('taille_cm', e.target.value)}
                />
              </div>
              <div className="field">
                <label>Poids (kg)</label>
                <input
                  type="number"
                  min="0"
                  step="0.1"
                  value={fiche.poids_kg}
                  onChange={(e) => maj('poids_kg', e.target.value)}
                />
              </div>
            </div>

            <div className="row">
              <div className="field">
                <label>Poste</label>
                <input
                  type="text"
                  list="bs-postes"
                  placeholder="Ex. Agent de securite"
                  value={fiche.poste}
                  onChange={(e) => maj('poste', e.target.value)}
                />
                <datalist id="bs-postes">
                  {postesConnus.map((p) => (
                    <option key={p} value={p} />
                  ))}
                </datalist>
              </div>
              <div className="field">
                <label>Taux horaire (EUR)</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={fiche.taux_horaire}
                  onChange={(e) => maj('taux_horaire', e.target.value)}
                />
              </div>
            </div>

            <div className="field">
              <label>Disponibilite</label>
              <div className="bs-checks">
                <label className="bs-check">
                  <input
                    type="checkbox"
                    checked={fiche.dispo_ete}
                    onChange={(e) => maj('dispo_ete', e.target.checked)}
                  />
                  Disponible ete
                </label>
                <label className="bs-check">
                  <input
                    type="checkbox"
                    checked={fiche.dispo_hiver}
                    onChange={(e) => maj('dispo_hiver', e.target.checked)}
                  />
                  Disponible hiver
                </label>
              </div>
            </div>

            <div className="row">
              {DOCUMENTS.map((doc) => {
                const nouveau = docsNouveaux[doc.cle];
                const chemin = fiche[`${doc.cle}_pathname`];
                const nomFichier = fiche[`${doc.cle}_nom_fichier`];
                return (
                  <div className="field" key={doc.cle}>
                    <label>
                      {doc.libelle} ({doc.aide})
                    </label>
                    <div className="bs-cv">
                      <input
                        ref={(el) => (inputsDocs.current[doc.cle] = el)}
                        type="file"
                        accept={doc.accept}
                        style={{ display: 'none' }}
                        onChange={(e) => choisirDocument(doc, e.target.files?.[0])}
                      />
                      <button
                        className="btn btn-secondary btn-sm"
                        type="button"
                        onClick={() => inputsDocs.current[doc.cle]?.click()}
                      >
                        {nouveau || chemin ? 'Remplacer' : `Ajouter : ${doc.libelle}`}
                      </button>
                      {nouveau && <span className="small">{nouveau.name} (envoye a l&apos;enregistrement)</span>}
                      {!nouveau && chemin && (
                        <a className="small" href={urlFichier(chemin, { nom: nomFichier })} target="_blank" rel="noreferrer">
                          {nomFichier || `Voir : ${doc.libelle}`}
                        </a>
                      )}
                      {(nouveau || chemin) && (
                        <button className="btn btn-ghost btn-sm" type="button" onClick={() => retirerDocument(doc)}>
                          Retirer
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="row" style={{ alignItems: 'center' }}>
              <button className="btn btn-primary" type="submit" disabled={enregistrement} style={{ flex: '0 0 auto' }}>
                {enregistrement ? etape || 'Enregistrement...' : editionId ? 'Enregistrer les modifications' : 'Ajouter a la base'}
              </button>
            </div>
          </form>
        </div>
      )}

      <div className="card">
        <div className="flex-between" style={{ marginBottom: 14, flexWrap: 'wrap', gap: 10 }}>
          <div className="card-title" style={{ margin: 0 }}>
            Base salaries
          </div>
          {!formOuvert && (
            <button className="btn btn-primary btn-sm" onClick={ouvrirNouvelle}>
              + Nouvelle fiche
            </button>
          )}
        </div>

        <div className="row" style={{ marginBottom: 6 }}>
          <div className="field">
            <input
              type="text"
              placeholder="Rechercher (nom, ville, email, telephone...)"
              value={recherche}
              onChange={(e) => setRecherche(e.target.value)}
            />
          </div>
          <div className="field">
            <select value={filtreDispo} onChange={(e) => setFiltreDispo(e.target.value)}>
              <option value="">Toutes disponibilites</option>
              <option value="ete">Disponible ete</option>
              <option value="hiver">Disponible hiver</option>
              <option value="les-deux">Ete et hiver</option>
            </select>
          </div>
          <div className="field">
            <select value={filtrePoste} onChange={(e) => setFiltrePoste(e.target.value)}>
              <option value="">Tous les postes</option>
              {postesConnus.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>
        </div>

        {chargement ? (
          <div className="empty-state">Chargement...</div>
        ) : profilsFiltres.length === 0 ? (
          <div className="empty-state">
            {profils.length === 0 ? 'Aucune fiche pour le moment.' : 'Aucune fiche ne correspond a ces filtres.'}
          </div>
        ) : (
          <div className="list">
            {profilsFiltres.map((p) => {
              const age = calculerAge(p.date_naissance);
              const libelle = p.prenom ? `${p.prenom} ${p.nom}` : p.nom;
              return (
                <div key={p.id}>
                <div className="list-row bs-row">
                  <div className="bs-photo">
                    {p.photo_pathname ? (
                      <img src={urlFichier(p.photo_pathname)} alt="" loading="lazy" />
                    ) : (
                      <span>{(p.prenom?.[0] || '') + (p.nom?.[0] || '')}</span>
                    )}
                  </div>
                  <div className="list-row-main" style={{ flex: 1 }}>
                    <div className="list-row-title">
                      {libelle}
                      {p.dispo_ete && (
                        <span className="pill pill-warning" style={{ marginLeft: 8 }}>
                          Ete
                        </span>
                      )}
                      {p.dispo_hiver && (
                        <span className="pill bs-pill-hiver" style={{ marginLeft: 6 }}>
                          Hiver
                        </span>
                      )}
                    </div>
                    <div className="list-row-sub">
                      {[p.poste, [p.ville, p.pays].filter(Boolean).join(', '), p.taux_horaire != null && `${formatEuros(p.taux_horaire)}/h`]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                    <div className="list-row-sub">
                      {[
                        p.telephone && <a key="t" href={`tel:${p.telephone}`}>{p.telephone}</a>,
                        p.email && <a key="e" href={`mailto:${p.email}`}>{p.email}</a>
                      ]
                        .filter(Boolean)
                        .reduce((acc, el, i) => (i ? [...acc, ' · ', el] : [el]), [])}
                    </div>
                    <div className="list-row-sub">
                      {[
                        p.date_naissance && `Ne(e) le ${formatDateFr(p.date_naissance)}${age != null ? ` (${age} ans)` : ''}`,
                        p.taille_cm && `${p.taille_cm} cm`,
                        p.poids_kg && `${Number(p.poids_kg)} kg`,
                        p.carte_pro_numero && `Carte pro ${p.carte_pro_numero}`,
                        p.num_secu && `N° secu ${p.num_secu}`
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </div>
                  </div>
                  <div className="bs-actions">
                    {DOCUMENTS.filter((doc) => p[`${doc.cle}_pathname`]).map((doc) => (
                      <a
                        key={doc.cle}
                        className="btn btn-secondary btn-sm"
                        href={urlFichier(p[`${doc.cle}_pathname`], { nom: p[`${doc.cle}_nom_fichier`] })}
                        target="_blank"
                        rel="noreferrer"
                      >
                        {doc.libelle}
                      </a>
                    ))}
                    {p.employee_id ? (
                      <span className="pill pill-success" style={{ alignSelf: 'center' }}>
                        {p.employe_actif === false ? 'Salarie (inactif)' : 'Salarie effectif'}
                      </span>
                    ) : (
                      <button
                        className="btn btn-primary btn-sm"
                        onClick={() => (embauche?.id === p.id ? setEmbauche(null) : ouvrirEmbauche(p))}
                      >
                        Passer en salarie
                      </button>
                    )}
                    <button
                      className="btn btn-secondary btn-sm"
                      onClick={() => setDocsOuvert((d) => (d === p.id ? null : p.id))}
                    >
                      {docsOuvert === p.id ? 'Fermer' : 'Documents'}
                    </button>
                    <button className="btn btn-ghost btn-sm" onClick={() => ouvrirEdition(p)}>
                      Modifier
                    </button>
                    <button className="btn btn-ghost btn-sm" onClick={() => supprimer(p)}>
                      Supprimer
                    </button>
                  </div>
                </div>
                {docsOuvert === p.id && (
                  <DocumentsRH profilId={p.id} employeeId={p.employee_id || null} nom={libelle} />
                )}
                {embauche?.id === p.id && (
                  <div className="bs-embauche">
                    <div style={{ fontWeight: 600, marginBottom: 4 }}>Passer {libelle} en salarie effectif</div>
                    <div className="small muted" style={{ marginBottom: 12 }}>
                      Un compte de pointage est cree avec son nom, prenom, date de naissance, carte pro, poste, taux et
                      photo. Il/elle se connectera avec le nom &laquo; {p.nom} &raquo; et le code ci-dessous.
                    </div>
                    {embaucheErreur && <div className="alert alert-error">{embaucheErreur}</div>}
                    <div className="row">
                      <div className="field">
                        <label>Code de connexion (4 car. min.)</label>
                        <input
                          type="text"
                          autoComplete="off"
                          value={embauche.code}
                          onChange={(e) => setEmbauche((x) => ({ ...x, code: e.target.value }))}
                        />
                      </div>
                      <div className="field">
                        <label>Date d&apos;entree</label>
                        <input
                          type="date"
                          value={embauche.dateEntree}
                          onChange={(e) => setEmbauche((x) => ({ ...x, dateEntree: e.target.value }))}
                        />
                      </div>
                      <div className="field">
                        <label>Taux horaire perso (optionnel)</label>
                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          placeholder="Taux du poste par defaut"
                          value={embauche.taux}
                          onChange={(e) => setEmbauche((x) => ({ ...x, taux: e.target.value }))}
                        />
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        className="btn btn-primary btn-sm"
                        disabled={embaucheEnCours}
                        onClick={() => confirmerEmbauche(p)}
                      >
                        {embaucheEnCours ? 'Creation...' : 'Creer le compte salarie'}
                      </button>
                      <button className="btn btn-ghost btn-sm" onClick={() => setEmbauche(null)}>
                        Annuler
                      </button>
                    </div>
                  </div>
                )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}
