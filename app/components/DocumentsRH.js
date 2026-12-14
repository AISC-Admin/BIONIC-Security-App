'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { upload } from '@vercel/blob/client';

// Panneau "Documents administratifs" d'une personne (espace responsable) :
// fiches de paie, contrat, certificat de travail, attestation France
// Travail... Utilise dans l'onglet Salaries (employeeId) et dans la Base
// salaries (profilId, + employeeId si la fiche a un compte salarie).

const MOIS = ['janv.', 'fevr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'aout', 'sept.', 'oct.', 'nov.', 'dec.'];

function libellePeriode(p) {
  if (!p) return '';
  const [a, m] = p.split('-').map(Number);
  return `${MOIS[m - 1]} ${a}`;
}

function nomFichierSur(nom) {
  return (nom || 'document')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^\w.\-]+/g, '_')
    .slice(-90);
}

function moisPrecedent() {
  const d = new Date();
  d.setDate(1);
  d.setMonth(d.getMonth() - 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

export function DocumentsRH({ employeeId = null, profilId = null, nom = '' }) {
  const [documents, setDocuments] = useState([]);
  const [types, setTypes] = useState([]);
  const [compteSalarie, setCompteSalarie] = useState(Boolean(employeeId));
  const [chargement, setChargement] = useState(true);
  const [type, setType] = useState('Fiche de paie');
  const [periode, setPeriode] = useState(moisPrecedent());
  const [visible, setVisible] = useState(true);
  const [fichiers, setFichiers] = useState([]);
  const [envoi, setEnvoi] = useState('');
  const [erreur, setErreur] = useState('');
  const [filtre, setFiltre] = useState('');
  const inputRef = useRef(null);

  const charger = useCallback(async () => {
    const q = new URLSearchParams();
    if (employeeId) q.set('employee_id', employeeId);
    if (profilId) q.set('profil_id', profilId);
    const res = await fetch(`/api/admin/documents-rh?${q.toString()}`);
    if (res.ok) {
      const data = await res.json();
      setDocuments(data.documents);
      setTypes(data.types);
      setCompteSalarie(Boolean(data.employeeId));
    }
    setChargement(false);
  }, [employeeId, profilId]);

  useEffect(() => {
    charger();
  }, [charger]);

  async function envoyer() {
    setErreur('');
    if (fichiers.length === 0) {
      setErreur('Choisissez au moins un fichier.');
      return;
    }
    const trop = fichiers.find((f) => f.size > 15 * 1024 * 1024);
    if (trop) {
      setErreur(`${trop.name} depasse 15 Mo.`);
      return;
    }
    const dossier = employeeId ? `salarie-${employeeId}` : `profil-${profilId}`;
    try {
      for (let i = 0; i < fichiers.length; i += 1) {
        const f = fichiers[i];
        setEnvoi(`Envoi ${i + 1}/${fichiers.length} : ${f.name}`);
        const blob = await upload(`documents-rh/${dossier}/${nomFichierSur(f.name)}`, f, {
          access: 'private',
          handleUploadUrl: '/api/admin/documents-rh/upload',
          contentType: f.type || undefined
        });
        const res = await fetch('/api/admin/documents-rh', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            employee_id: employeeId,
            profil_id: profilId,
            type,
            nom: f.name,
            pathname: blob.pathname,
            periode: type === 'Fiche de paie' ? periode : null,
            visible_salarie: visible
          })
        });
        if (!res.ok) {
          const d = await res.json().catch(() => ({}));
          throw new Error(d.erreur || 'enregistrement impossible');
        }
      }
      setFichiers([]);
      if (inputRef.current) inputRef.current.value = '';
      await charger();
    } catch (e) {
      setErreur(`Envoi impossible : ${e?.message || e}. Verifiez que le store Vercel Blob (prive) est connecte au projet.`);
    } finally {
      setEnvoi('');
    }
  }

  async function basculerVisible(d) {
    await fetch(`/api/admin/documents-rh/${d.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ visible_salarie: !d.visible_salarie })
    });
    charger();
  }

  async function supprimer(d) {
    if (!window.confirm(`Supprimer definitivement le document "${d.nom || d.type}" ?`)) return;
    await fetch(`/api/admin/documents-rh/${d.id}`, { method: 'DELETE' });
    charger();
  }

  const affiches = filtre ? documents.filter((d) => d.type === filtre) : documents;
  const typesPresents = [...new Set(documents.map((d) => d.type))];

  return (
    <div className="docs-rh">
      <div style={{ fontWeight: 600, marginBottom: 4 }}>Documents administratifs{nom ? ` — ${nom}` : ''}</div>
      <div className="small muted" style={{ marginBottom: 12 }}>
        Fiches de paie, contrat, certificat de travail, attestation France Travail... Fichiers stockes en prive.
        {compteSalarie
          ? ' Les documents "visibles" apparaissent aussi dans l’espace du salarie.'
          : ' Cette personne n’a pas encore de compte salarie : elle verra ses documents une fois passee en salarie.'}
      </div>

      {erreur && <div className="alert alert-error">{erreur}</div>}

      <div className="row" style={{ alignItems: 'flex-end' }}>
        <div className="field">
          <label>Type de document</label>
          <select value={type} onChange={(e) => setType(e.target.value)}>
            {(types.length ? types : ['Fiche de paie', 'Autre']).map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>
        {type === 'Fiche de paie' && (
          <div className="field">
            <label>Mois de paie</label>
            <input type="month" value={periode} onChange={(e) => setPeriode(e.target.value)} />
          </div>
        )}
        <div className="field">
          <label>Fichier(s) (PDF, image, Word - 15 Mo max.)</label>
          <input
            ref={inputRef}
            type="file"
            multiple
            accept=".pdf,.jpg,.jpeg,.png,.webp,.heic,.doc,.docx,application/pdf,image/*"
            onChange={(e) => setFichiers(Array.from(e.target.files || []))}
            style={{ fontSize: 13 }}
          />
        </div>
      </div>
      <div style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap', marginBottom: 14 }}>
        <label className="bs-check" style={{ textTransform: 'none', letterSpacing: 'normal', fontSize: 14 }}>
          <input type="checkbox" checked={visible} onChange={(e) => setVisible(e.target.checked)} />
          Visible par le salarie dans son espace
        </label>
        <button className="btn btn-primary btn-sm" disabled={Boolean(envoi)} onClick={envoyer}>
          {envoi || 'Ajouter le document'}
        </button>
      </div>

      {chargement ? (
        <div className="small muted">Chargement...</div>
      ) : documents.length === 0 ? (
        <div className="small muted">Aucun document pour le moment.</div>
      ) : (
        <>
          {typesPresents.length > 1 && (
            <div style={{ marginBottom: 8, maxWidth: 320 }}>
              <select value={filtre} onChange={(e) => setFiltre(e.target.value)} style={{ padding: '6px 30px 6px 10px', fontSize: 13 }}>
                <option value="">Tous les types ({documents.length})</option>
                {typesPresents.map((t) => (
                  <option key={t} value={t}>
                    {t} ({documents.filter((d) => d.type === t).length})
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="table-wrap" style={{ maxHeight: 360 }}>
            <table>
              <thead>
                <tr>
                  <th>Type</th>
                  <th>Periode</th>
                  <th>Fichier</th>
                  <th>Ajoute le</th>
                  <th>Salarie</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {affiches.map((d) => (
                  <tr key={d.id}>
                    <td style={{ fontWeight: 600 }}>{d.type}</td>
                    <td>{libellePeriode(d.periode)}</td>
                    <td>
                      <a href={`/api/admin/documents-rh/${d.id}`} target="_blank" rel="noreferrer">
                        {d.nom || 'Ouvrir'}
                      </a>
                    </td>
                    <td>{new Date(d.created_at).toLocaleDateString('fr-FR')}</td>
                    <td>
                      <span
                        className={`pill ${d.visible_salarie ? 'pill-success' : 'pill-warning'}`}
                        style={{ cursor: 'pointer' }}
                        title="Cliquer pour montrer / cacher ce document au salarie"
                        onClick={() => basculerVisible(d)}
                      >
                        {d.visible_salarie ? 'Visible' : 'Masque'}
                      </span>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <a className="btn btn-ghost btn-sm" href={`/api/admin/documents-rh/${d.id}?telecharger=1`}>
                        Telecharger
                      </a>
                      <button className="btn btn-ghost btn-sm" onClick={() => supprimer(d)}>
                        &times;
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
