# Sécurisation de l'authentification (novembre 2026)

Suite à l'audit du 28/11/2026 : aucune intrusion, mais des mots de passe faibles ou partagés, et aucun moyen de savoir quel compte s'était connecté depuis quelle adresse.

| Sujet | Où | État |
|---|---|---|
| Politique de mots de passe (une seule source) | `packages/shared/src/password-policy.ts` | fait |
| Changement obligatoire après réinitialisation | `SessionGuard`, écran `/changer-mot-de-passe` | fait |
| Réinitialisation (bouton admin et script) | `apps/api/src/auth/password-reset.service.ts`, `reset-passwords.cli.ts` | fait |
| Sessions : 30 j absolus, 7 j d'inactivité, `__Host-`, IP | `session.service.ts`, `auth-cookie.service.ts` | fait |
| Appareils connectés, déconnexion de tous | Compte, Administration › Comptes | fait |
| Journal de sécurité (90 jours) | table `audit_events`, Administration › Comptes | fait |
| En-têtes : CSP avec nonce, HSTS, frame-ancestors | `apps/web/proxy.ts`, `lib/csp.ts`, `next.config.ts`, `app.setup.ts` | fait |
| nginx : `limit_req`, `server_tokens off`, vraie IP | `deploy/nginx/inventaire.conf.example` | à appliquer à la main sur le VPS |
| Conteneurs : `read_only`, `cap_drop: ALL`, `no-new-privileges`, mémoire et processus bornés | `docker-compose.yml` | fait |
| Images Docker épinglées par empreinte, GitHub Actions par SHA (mises à jour par Dependabot) | Dockerfiles, `docker-compose.yml`, `.github/workflows` | fait |
| Dépendances | `npm audit` : 0 vulnérabilité en production | fait |

## Règles

- **Mot de passe** : 8 à 128 caractères, avec une minuscule, une majuscule, un chiffre et un caractère spécial. Il ne doit pas contenir le pseudo. Il ne doit pas être un mot de passe courant : la liste embarquée compte environ 10 000 entrées, et le mot est testé tel quel puis réduit à ses lettres, ce qui refuse aussi « Password123! » ou « Azerty2024 ». La règle s'applique à la création par l'admin, au changement et au premier mot de passe d'un foyer créé en ligne de commande. Le premier admin du `.env` n'est pas bloqué : si son mot de passe ne respecte pas la règle, il devra le changer à sa première connexion.
- **Compte créé par l'admin** : la personne doit changer son mot de passe à la première connexion. L'admin ne choisit plus le mot de passe d'un compte existant : il le **réinitialise**, et un mot de passe temporaire de 16 caractères s'affiche une seule fois.
- **Changement obligatoire** : tant qu'il est en attente, toute route de l'API répond `403 { code: "PASSWORD_CHANGE_REQUIRED" }`, sauf `GET /auth/me`, `POST /auth/password` et `POST /auth/logout`. Le web renvoie sur `/changer-mot-de-passe`.
- **Changement de mot de passe** : il exige l'ancien et refuse un nouveau identique. Il ferme les autres sessions et renseigne `password_changed_at`.
- **Sessions** : un nouvel identifiant à chaque connexion. La session expire 30 jours après la connexion, sans jamais être prolongée, ou après 7 jours sans activité. Le cookie est `HttpOnly`, `Secure`, `SameSite=Lax` et `__Host-inv_session` en https. `Lax` plutôt que `Strict` : un lien ouvert depuis un message doit arriver connecté. Les requêtes qui modifient sont de toute façon vérifiées sur l'en-tête `Origin`.
- **Journal** (`audit_events`) : connexions réussies, échouées et bloquées, déconnexions, changements et réinitialisations de mot de passe, actions admin, abonnements push. Chaque ligne garde le pseudo, l'IP, le User-Agent et la date, jamais de secret. Pour le push, seul l'hôte du service est gardé. Les lignes sont purgées après 90 jours, à 3 h 15. Pour lire le journal : Administration › Comptes › Journal de sécurité, ou en SQL (`select * from audit_events order by id desc limit 50`).
- **Vraie IP** : l'API ne lit `X-Forwarded-For` que si la requête porte `X-Proxy-Secret`. nginx envoie `$remote_addr`, jamais un en-tête fourni par le client.

## Migration 0006

Elle est purement additive. Sur `users` : `must_change_password boolean not null default false` et `password_changed_at timestamptz`. Sur `sessions` : `ip text`. Plus une nouvelle table `audit_events`. Aucune autre table n'est touchée. Le retour arrière est en tête du fichier `apps/api/drizzle/0006_security.sql`.

Effet au déploiement : le cookie change de nom (`__Host-inv_session`), donc **tout le monde est déconnecté une fois**. Les sessions déjà ouvertes avant le déploiement expirent aussi au plus tard 30 jours après leur création.

## Ordre de mise en production (chaque étape attend l'accord de Lucas)

1. **Sauvegarde et test de restauration**, sur le VPS, dans `/opt/inventaire` :

   ```bash
   scripts/backup-db.sh
   dump=$(ls -t backups/inventaire-*.sql.gz | head -1)
   docker compose exec -T db createdb -U inventaire inventaire_restore_test
   RESTORE_DB=inventaire_restore_test scripts/restore-db.sh "$dump"
   for t in users households stock_items products sessions; do
     printf '%s ' "$t"
     docker compose exec -T db psql -U inventaire -At -d inventaire -c "select count(*) from $t" | tr '\n' ' '
     docker compose exec -T db psql -U inventaire -At -d inventaire_restore_test -c "select count(*) from $t"
   done
   docker compose exec -T db dropdb -U inventaire inventaire_restore_test
   ```

2. **Déploiement** : `./deploy.sh`. La migration 0006 s'applique au démarrage de l'API.
3. **nginx** : reporter dans `/opt/proxy/conf.d/inventaire.conf` les changements de `deploy/nginx/inventaire.conf.example` : la ligne `limit_req_zone` en tête, `server_tokens off`, les en-têtes, le bloc `location ~ ^/api/auth/(login|password)$`, et `X-Forwarded-For $remote_addr` dans chaque bloc. Puis `docker exec easyq-nginx-1 nginx -t && docker exec easyq-nginx-1 nginx -s reload`.
4. **Vérifications** :
   - connexion admin, page Compte (appareils connectés), Administration › Comptes (journal) ;
   - changement de mot de passe d'un compte de test ;
   - isolation : un membre d'un foyer ne voit rien d'un autre ;
   - `curl -sI https://inventaire.lucaszivan.app/connexion`, qui doit montrer `content-security-policy` avec un nonce, `strict-transport-security`, `x-frame-options: DENY`, et aucun `server: nginx/x.y` ni `x-powered-by` ;
   - limitation du débit : `for i in $(seq 12); do curl -s -o /dev/null -w '%{http_code} ' -X POST -H 'Origin: https://inventaire.lucaszivan.app' -H 'Content-Type: application/json' -d '{"username":"test-debit","password":"x"}' https://inventaire.lucaszivan.app/api/auth/login; done` doit finir par des `429` ;
   - `docker compose exec -T db psql -U inventaire -d inventaire -c "select event, username, ip, created_at from audit_events order by id desc limit 10"`.
5. **Réinitialisation** :

   ```bash
   docker compose exec api node dist/auth/reset-passwords.cli.js            # simulation (liste)
   docker compose exec api node dist/auth/reset-passwords.cli.js --apply    # après accord
   ```

   La liste « pseudo → mot de passe temporaire » ne s'affiche qu'une fois, dans le terminal. Ne pas la rediriger vers un fichier. Chaque mot de passe se transmet par un canal privé. Pour un seul compte : `--apply --user <pseudo>`, ou le bouton « Réinitialiser le mot de passe » de l'administration.
6. **Ménage proposé** : supprimer les vieux `.env.bak-*` de `/opt/inventaire` après avoir vérifié qu'ils ne servent plus (`ls -la /opt/inventaire/.env.bak-*`). Ils sont exclus de git et de l'image Docker (`.gitignore` et `.dockerignore` : `.env.*`).
