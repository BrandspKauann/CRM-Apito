import {timingSafeEqual} from 'node:crypto';
import {query, transaction} from './db.mjs';

const challengeAttempts = 5;

export function createAccountStore({query, transaction}) {
  return {
    async findAccount(email) {
      const {rows:[account]} = await query(`
        SELECT email, name, password_hash AS "passwordHash", two_factor AS "twoFactor"
        FROM crm_auth.accounts WHERE email = $1`, [email]);
      return account ?? null;
    },

    async allowAttempt(scope, key, max, windowSeconds) {
      const result = await query(`
        WITH attempted AS (
          INSERT INTO crm_auth.rate_limits AS limits (scope, key_digest, attempts, expires_at)
          VALUES ($1, $2, 1, statement_timestamp() + $4::integer * interval '1 second')
          ON CONFLICT (scope, key_digest) DO UPDATE SET
            attempts = CASE WHEN limits.expires_at <= statement_timestamp() THEN 1 ELSE limits.attempts + 1 END,
            expires_at = CASE WHEN limits.expires_at <= statement_timestamp() THEN EXCLUDED.expires_at ELSE limits.expires_at END
          WHERE limits.expires_at <= statement_timestamp() OR limits.attempts < $3
          RETURNING attempts
        ), expired AS (
          SELECT key_digest FROM crm_auth.rate_limits
          WHERE scope = $1 AND key_digest <> $2 AND expires_at <= statement_timestamp()
            AND EXISTS (SELECT FROM attempted)
          ORDER BY expires_at LIMIT 20 FOR UPDATE SKIP LOCKED
        ), removed AS (
          DELETE FROM crm_auth.rate_limits AS limits USING expired
          WHERE limits.scope = $1 AND limits.key_digest = expired.key_digest
        )
        SELECT attempts FROM attempted`, [scope, key, max, windowSeconds]);
      return result.rowCount > 0;
    },

    async createChallenge({id, kind, email, digest, pending, expiresAt}) {
      await query(`
        WITH issued AS (
          INSERT INTO crm_auth.challenges (id, kind, email, code_digest, pending, expires_at)
          VALUES ($1, $2, $3, $4, $5, $6)
          ON CONFLICT (kind, email) DO UPDATE SET
            id = EXCLUDED.id, code_digest = EXCLUDED.code_digest, pending = EXCLUDED.pending,
            attempts = 0, expires_at = EXCLUDED.expires_at
          RETURNING id
        ), expired AS (
          SELECT id FROM crm_auth.challenges
          WHERE (kind, email) <> ($2, $3) AND expires_at <= statement_timestamp()
            AND EXISTS (SELECT FROM issued)
          ORDER BY expires_at LIMIT 50 FOR UPDATE SKIP LOCKED
        )
        DELETE FROM crm_auth.challenges AS challenges USING expired WHERE challenges.id = expired.id`,
      [id, kind, email, digest, pending, expiresAt]);
    },

    async deleteChallenge(id) {
      await query('DELETE FROM crm_auth.challenges WHERE id = $1', [id]);
    },

    async verifyChallenge({id, kind, digest}) {
      if (!/^[0-9a-f]{64}$/.test(digest)) return null;
      return transaction(async client => {
        const {rows:[challenge]} = await client.query(`
          SELECT email, code_digest, pending, attempts FROM crm_auth.challenges
          WHERE id = $1 AND kind = $2 AND expires_at > statement_timestamp()
          FOR UPDATE`, [id, kind]);
        if (!challenge) return null;

        const matches = timingSafeEqual(Buffer.from(digest, 'hex'), Buffer.from(challenge.code_digest, 'hex'));
        if (!matches && challenge.attempts + 1 < challengeAttempts) {
          await client.query('UPDATE crm_auth.challenges SET attempts = attempts + 1 WHERE id = $1', [id]);
          return null;
        }
        const consumed = await client.query(`
          DELETE FROM crm_auth.challenges WHERE id = $1 AND expires_at > statement_timestamp()
          RETURNING id`, [id]);
        if (!consumed.rowCount || !matches || challenge.attempts >= challengeAttempts) return null;

        const {email, pending:{name, passwordHash, twoFactor, remember}} = challenge;
        if (kind === 'login') return {email, remember};
        const created = await client.query(`
          INSERT INTO crm_auth.accounts (email, name, password_hash, two_factor)
          VALUES ($1, $2, $3, $4) ON CONFLICT (email) DO NOTHING RETURNING email`, [email, name, passwordHash, twoFactor]);
        return created.rowCount ? {email, name, remember} : null;
      });
    },

    async createSession({digest, user, expiresAt}) {
      await query(`
        WITH pruning AS (
          SELECT pg_try_advisory_xact_lock(hashtextextended('crm_auth.sessions:cleanup', 0)) AS available
        ), expired AS (
          SELECT digest FROM crm_auth.sessions
          WHERE digest <> $1 AND expires_at <= statement_timestamp() AND (SELECT available FROM pruning)
          ORDER BY expires_at LIMIT 50
        ), removed AS (
          DELETE FROM crm_auth.sessions AS sessions USING expired WHERE sessions.digest = expired.digest
        )
        INSERT INTO crm_auth.sessions (digest, username, expires_at) VALUES ($1, $2, $3)`, [digest, user, expiresAt]);
    },

    async getSession(digest) {
      const {rows:[session]} = await query(`
        SELECT username FROM crm_auth.sessions WHERE digest = $1 AND expires_at > statement_timestamp()`, [digest]);
      return session?.username ?? null;
    },

    async deleteSession(digest) {
      await query('DELETE FROM crm_auth.sessions WHERE digest = $1', [digest]);
    }
  };
}

export const accountStore = createAccountStore({query, transaction});
