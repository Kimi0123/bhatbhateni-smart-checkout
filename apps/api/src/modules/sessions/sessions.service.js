import { Op, QueryTypes, UniqueConstraintError } from 'sequelize';
import { sequelize } from '../../db/index.js';
import { AppError } from '../../utils/AppError.js';
import {
  OPEN_SESSION_STATUSES,
  SESSION_IDLE_TIMEOUT_SECONDS,
  ShoppingSession
} from './shoppingSession.model.js';

function isOpenSessionUniqueViolation(error) {
  return (
    error instanceof UniqueConstraintError &&
    error.original?.constraint === 'shopping_sessions_one_open_per_user'
  );
}

export async function acquireUserSessionLock(userId, transaction) {
  await sequelize.query('SELECT pg_advisory_xact_lock(hashtextextended(:lockKey, 0));', {
    replacements: { lockKey: `shopping_session:${userId}` },
    transaction
  });
}

export async function getDatabaseClock(transaction, { duplicateWindowSeconds = 0 } = {}) {
  const [row] = await sequelize.query(
    `SELECT
       CURRENT_TIMESTAMP AS now,
       (CURRENT_TIMESTAMP + make_interval(secs => :timeoutSeconds)) AS next_expires_at,
       (CURRENT_TIMESTAMP - make_interval(secs => :duplicateWindowSeconds)) AS duplicate_cutoff;`,
    {
      replacements: {
        timeoutSeconds: SESSION_IDLE_TIMEOUT_SECONDS,
        duplicateWindowSeconds
      },
      type: QueryTypes.SELECT,
      transaction
    }
  );

  return {
    now: new Date(row.now),
    nextExpiresAt: new Date(row.next_expires_at),
    duplicateCutoff: new Date(row.duplicate_cutoff)
  };
}

export function serializeSession(session) {
  return {
    id: session.id,
    status: session.status,
    started_at: session.started_at,
    last_activity_at: session.last_activity_at,
    expires_at: session.expires_at,
    ended_at: session.ended_at
  };
}

async function findOpenSessionForUser(userId, transaction) {
  return ShoppingSession.findOne({
    where: {
      user_id: userId,
      status: { [Op.in]: OPEN_SESSION_STATUSES }
    },
    transaction,
    lock: transaction.LOCK.UPDATE
  });
}

export async function startOrResumeSession(userId) {
  return sequelize.transaction(async (transaction) => {
    await acquireUserSessionLock(userId, transaction);
    const { now, nextExpiresAt } = await getDatabaseClock(transaction);

    const existing = await findOpenSessionForUser(userId, transaction);

    if (existing) {
      if (existing.expires_at.getTime() <= now.getTime()) {
        await existing.update(
          {
            status: 'expired',
            ended_at: now,
            updated_at: now
          },
          { transaction }
        );
      } else {
        await existing.update(
          {
            last_activity_at: now,
            expires_at: nextExpiresAt,
            updated_at: now
          },
          { transaction }
        );
        return { created: false, session: serializeSession(existing) };
      }
    }

    try {
      const created = await sequelize.transaction({ transaction }, async (savepoint) => {
        return ShoppingSession.create(
          {
            user_id: userId,
            status: 'active',
            started_at: now,
            last_activity_at: now,
            expires_at: nextExpiresAt,
            ended_at: null,
            created_at: now,
            updated_at: now
          },
          { transaction: savepoint }
        );
      });

      return { created: true, session: serializeSession(created) };
    } catch (error) {
      if (!isOpenSessionUniqueViolation(error)) {
        throw error;
      }

      const concurrent = await findOpenSessionForUser(userId, transaction);
      if (!concurrent) {
        throw error;
      }

      await concurrent.update(
        {
          last_activity_at: now,
          expires_at: nextExpiresAt,
          updated_at: now
        },
        { transaction }
      );
      return { created: false, session: serializeSession(concurrent) };
    }
  });
}

export async function getCurrentSession(userId) {
  const outcome = await sequelize.transaction(async (transaction) => {
    await acquireUserSessionLock(userId, transaction);
    const { now } = await getDatabaseClock(transaction);

    const existing = await findOpenSessionForUser(userId, transaction);
    if (!existing) {
      return { found: false };
    }

    if (existing.expires_at.getTime() <= now.getTime()) {
      await existing.update(
        {
          status: 'expired',
          ended_at: now,
          updated_at: now
        },
        { transaction }
      );
      return { found: false };
    }

    return { found: true, session: serializeSession(existing) };
  });

  if (!outcome.found) {
    throw new AppError(404, 'NOT_FOUND', 'No active shopping session');
  }

  return outcome.session;
}

export async function cancelSession(sessionId, userId) {
  const outcome = await sequelize.transaction(async (transaction) => {
    await acquireUserSessionLock(userId, transaction);
    const { now } = await getDatabaseClock(transaction);

    const session = await ShoppingSession.findOne({
      where: {
        id: sessionId,
        user_id: userId
      },
      transaction,
      lock: transaction.LOCK.UPDATE
    });

    if (!session) {
      return { kind: 'not_found' };
    }

    if (session.status === 'paid' || session.status === 'completed') {
      return { kind: 'conflict' };
    }

    if (OPEN_SESSION_STATUSES.includes(session.status)) {
      if (session.expires_at.getTime() <= now.getTime()) {
        await session.update(
          {
            status: 'expired',
            ended_at: now,
            updated_at: now
          },
          { transaction }
        );
        return { kind: 'ok', session: serializeSession(session) };
      }

      // TODO(payment): Once payment records exist, disallow cancelling a 'checkout' session that already has a payment.
      await session.update(
        {
          status: 'cancelled',
          ended_at: now,
          updated_at: now
        },
        { transaction }
      );
      return { kind: 'ok', session: serializeSession(session) };
    }

    return { kind: 'ok', session: serializeSession(session) };
  });

  if (outcome.kind === 'not_found') {
    throw new AppError(404, 'NOT_FOUND', 'Shopping session not found');
  }

  if (outcome.kind === 'conflict') {
    throw new AppError(
      409,
      'SESSION_NOT_CANCELLABLE',
      'Paid or completed sessions cannot be cancelled'
    );
  }

  return outcome.session;
}
