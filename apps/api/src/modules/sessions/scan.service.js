import { Op } from 'sequelize';
import { sequelize } from '../../db/index.js';
import { AppError } from '../../utils/AppError.js';
import { findProductByCode } from '../catalogue/catalogue.service.js';
import { Product } from '../catalogue/product.model.js';
import { CART_ITEM_MAX_QUANTITY, CartItem } from './cartItem.model.js';
import {
  SCAN_DUPLICATE_WINDOW_SECONDS,
  SESSION_SCAN_MAX_EVENTS,
  ScanEvent
} from './scanEvent.model.js';
import { ShoppingSession } from './shoppingSession.model.js';
import { acquireUserSessionLock, getDatabaseClock, serializeSession } from './sessions.service.js';

function serializeScannedProduct(product) {
  return {
    id: product.id,
    name: product.name,
    sku: product.sku,
    unit_price_paisa: product.price_paisa
  };
}

function serializeCartItem(cartItem, unitPricePaisa) {
  return {
    product_id: cartItem.product_id,
    quantity: cartItem.quantity,
    line_total_paisa: unitPricePaisa * cartItem.quantity
  };
}

function buildScanResponse({ outcome, replayed, session, product = null, cartItem = null }) {
  const response = {
    outcome,
    replayed,
    session: serializeSession(session)
  };

  if (product) {
    response.product = serializeScannedProduct(product);

    if (cartItem) {
      response.cart_item = serializeCartItem(cartItem, product.price_paisa);
    }
  }

  return response;
}

async function touchSessionActivity(session, clock, transaction) {
  await session.update(
    {
      last_activity_at: clock.now,
      expires_at: clock.nextExpiresAt,
      updated_at: clock.now
    },
    { transaction }
  );
}

async function buildReplayPayload(existingEvent, session, transaction) {
  let product = null;
  let cartItem = null;

  // Never expose product data for unknown_code or product_unavailable outcomes.
  if (
    existingEvent.outcome !== 'unknown_code' &&
    existingEvent.outcome !== 'product_unavailable' &&
    existingEvent.product_id
  ) {
    product = await Product.findByPk(existingEvent.product_id, { transaction });
    cartItem = await CartItem.findOne({
      where: {
        session_id: session.id,
        product_id: existingEvent.product_id
      },
      transaction
    });
  }

  return buildScanResponse({
    outcome: existingEvent.outcome,
    replayed: true,
    session,
    product,
    cartItem
  });
}

export async function scanSessionItem({
  sessionId,
  userId,
  code,
  source,
  clientEventId,
  confirmDuplicate
}) {
  const result = await sequelize.transaction(async (transaction) => {
    // Take the same lock order as cancelSession (user advisory lock, then session row) to prevent deadlocks.
    await acquireUserSessionLock(userId, transaction);
    const clock = await getDatabaseClock(transaction, {
      duplicateWindowSeconds: SCAN_DUPLICATE_WINDOW_SECONDS
    });

    const session = await ShoppingSession.findOne({
      where: { id: sessionId, user_id: userId },
      transaction,
      lock: transaction.LOCK.UPDATE
    });

    if (!session) {
      return { kind: 'not_found' };
    }

    const existingEvent = await ScanEvent.findOne({
      where: {
        session_id: session.id,
        client_event_id: clientEventId
      },
      transaction
    });

    if (existingEvent) {
      const matches =
        existingEvent.code === code &&
        existingEvent.source === source &&
        existingEvent.confirm_duplicate === confirmDuplicate;

      if (!matches) {
        return { kind: 'idempotency_conflict' };
      }

      const payload = await buildReplayPayload(existingEvent, session, transaction);
      return { kind: 'ok', payload };
    }

    if (session.status === 'active' && session.expires_at.getTime() <= clock.now.getTime()) {
      await session.update(
        {
          status: 'expired',
          ended_at: clock.now,
          updated_at: clock.now
        },
        { transaction }
      );
      return { kind: 'session_expired' };
    }

    if (session.status === 'expired') {
      return { kind: 'session_expired' };
    }

    if (session.status !== 'active') {
      return { kind: 'session_not_active' };
    }

    const existingEventCount = await ScanEvent.count({
      where: { session_id: session.id },
      transaction
    });

    if (existingEventCount >= SESSION_SCAN_MAX_EVENTS) {
      return { kind: 'scan_limit_reached' };
    }

    const matchedProduct = await findProductByCode(code, { transaction });

    if (!matchedProduct) {
      await ScanEvent.create(
        {
          session_id: session.id,
          client_event_id: clientEventId,
          code,
          source,
          outcome: 'unknown_code',
          product_id: null,
          confirm_duplicate: confirmDuplicate,
          created_at: clock.now
        },
        { transaction }
      );
      await touchSessionActivity(session, clock, transaction);
      return {
        kind: 'ok',
        payload: buildScanResponse({
          outcome: 'unknown_code',
          replayed: false,
          session
        })
      };
    }

    if (!matchedProduct.is_active || !matchedProduct.category?.is_active) {
      await ScanEvent.create(
        {
          session_id: session.id,
          client_event_id: clientEventId,
          code,
          source,
          outcome: 'product_unavailable',
          product_id: matchedProduct.id,
          confirm_duplicate: confirmDuplicate,
          created_at: clock.now
        },
        { transaction }
      );
      await touchSessionActivity(session, clock, transaction);
      return {
        kind: 'ok',
        payload: buildScanResponse({
          outcome: 'product_unavailable',
          replayed: false,
          session
        })
      };
    }

    const existingCartItem = await CartItem.findOne({
      where: {
        session_id: session.id,
        product_id: matchedProduct.id
      },
      transaction
    });

    let recentAddedEvent = null;
    if (!confirmDuplicate) {
      recentAddedEvent = await ScanEvent.findOne({
        where: {
          session_id: session.id,
          product_id: matchedProduct.id,
          outcome: 'added',
          created_at: {
            [Op.gte]: clock.duplicateCutoff
          }
        },
        order: [['created_at', 'DESC']],
        transaction
      });
    }

    if (recentAddedEvent) {
      await ScanEvent.create(
        {
          session_id: session.id,
          client_event_id: clientEventId,
          code,
          source,
          outcome: 'confirm_duplicate',
          product_id: matchedProduct.id,
          confirm_duplicate: confirmDuplicate,
          created_at: clock.now
        },
        { transaction }
      );
      await touchSessionActivity(session, clock, transaction);
      return {
        kind: 'ok',
        payload: buildScanResponse({
          outcome: 'confirm_duplicate',
          replayed: false,
          session,
          product: matchedProduct,
          cartItem: existingCartItem
        })
      };
    }

    if (existingCartItem && existingCartItem.quantity >= CART_ITEM_MAX_QUANTITY) {
      await ScanEvent.create(
        {
          session_id: session.id,
          client_event_id: clientEventId,
          code,
          source,
          outcome: 'quantity_limit',
          product_id: matchedProduct.id,
          confirm_duplicate: confirmDuplicate,
          created_at: clock.now
        },
        { transaction }
      );
      await touchSessionActivity(session, clock, transaction);
      return {
        kind: 'ok',
        payload: buildScanResponse({
          outcome: 'quantity_limit',
          replayed: false,
          session,
          product: matchedProduct,
          cartItem: existingCartItem
        })
      };
    }

    let updatedCartItem;
    if (existingCartItem) {
      await existingCartItem.update(
        {
          quantity: existingCartItem.quantity + 1,
          updated_at: clock.now
        },
        { transaction }
      );
      updatedCartItem = existingCartItem;
    } else {
      updatedCartItem = await CartItem.create(
        {
          session_id: session.id,
          product_id: matchedProduct.id,
          quantity: 1,
          created_at: clock.now,
          updated_at: clock.now
        },
        { transaction }
      );
    }

    await ScanEvent.create(
      {
        session_id: session.id,
        client_event_id: clientEventId,
        code,
        source,
        outcome: 'added',
        product_id: matchedProduct.id,
        confirm_duplicate: confirmDuplicate,
        created_at: clock.now
      },
      { transaction }
    );
    await touchSessionActivity(session, clock, transaction);

    return {
      kind: 'ok',
      payload: buildScanResponse({
        outcome: 'added',
        replayed: false,
        session,
        product: matchedProduct,
        cartItem: updatedCartItem
      })
    };
  });

  if (result.kind === 'not_found') {
    throw new AppError(404, 'NOT_FOUND', 'Shopping session not found');
  }

  if (result.kind === 'idempotency_conflict') {
    throw new AppError(
      409,
      'IDEMPOTENCY_CONFLICT',
      'client_event_id was already used with different scan details'
    );
  }

  if (result.kind === 'session_expired') {
    throw new AppError(409, 'SESSION_EXPIRED', 'Shopping session has expired');
  }

  if (result.kind === 'session_not_active') {
    throw new AppError(409, 'SESSION_NOT_ACTIVE', 'Shopping session is not active');
  }

  if (result.kind === 'scan_limit_reached') {
    throw new AppError(
      429,
      'SCAN_LIMIT_REACHED',
      'Maximum scan events reached for this shopping session'
    );
  }

  return result.payload;
}
