import { Op, Sequelize } from 'sequelize';
import { sequelize } from '../../db/index.js';
import { AppError } from '../../utils/AppError.js';
import { escapeLikePattern } from '../catalogue/catalogue.service.js';
import { Category } from '../catalogue/category.model.js';
import { Product } from '../catalogue/product.model.js';
import { User } from '../users/user.model.js';
import { Inventory } from './inventory.model.js';
import { StockMovement } from './stockMovement.model.js';

export const PG_INT32_MAX = 2_147_483_647;

function buildPagination(page, limit, total) {
  return {
    page,
    limit,
    total,
    total_pages: total === 0 ? 0 : Math.ceil(total / limit)
  };
}

async function acquireRequestLock(requestId, transaction) {
  await sequelize.query('SELECT pg_advisory_xact_lock(hashtextextended(:requestId, 0));', {
    replacements: { requestId },
    transaction
  });
}

function inventoryProductInclude({ activeOnly = false, search } = {}) {
  const productWhere = {};
  if (activeOnly) {
    productWhere.is_active = true;
  }
  if (search && search.length > 0) {
    const pattern = `%${escapeLikePattern(search)}%`;
    productWhere[Op.or] = [{ name: { [Op.iLike]: pattern } }, { sku: { [Op.iLike]: pattern } }];
  }

  return [
    {
      model: Product,
      as: 'product',
      required: true,
      ...(Object.keys(productWhere).length > 0 ? { where: productWhere } : {}),
      include: [
        {
          model: Category,
          as: 'category',
          required: true,
          ...(activeOnly ? { where: { is_active: true } } : {})
        }
      ]
    }
  ];
}

export async function listInventory({ page, limit, search }) {
  const { rows, count } = await Inventory.findAndCountAll({
    include: inventoryProductInclude({ activeOnly: false, search }),
    order: [
      [{ model: Product, as: 'product' }, 'name', 'ASC'],
      ['product_id', 'ASC']
    ],
    limit,
    offset: (page - 1) * limit
  });

  return {
    items: rows.map((row) => row.toJSON()),
    pagination: buildPagination(page, limit, count)
  };
}

export async function listLowStock({ page, limit }) {
  const { rows, count } = await Inventory.findAndCountAll({
    where: Sequelize.where(
      Sequelize.col('Inventory.quantity'),
      Op.lte,
      Sequelize.col('Inventory.reorder_level')
    ),
    include: inventoryProductInclude({ activeOnly: true }),
    order: [
      [{ model: Product, as: 'product' }, 'name', 'ASC'],
      ['product_id', 'ASC']
    ],
    limit,
    offset: (page - 1) * limit
  });

  return {
    items: rows.map((row) => row.toJSON()),
    pagination: buildPagination(page, limit, count)
  };
}

export async function getInventoryByProductId(productId) {
  const inventory = await Inventory.findOne({
    where: { product_id: productId },
    include: inventoryProductInclude({ activeOnly: false })
  });

  if (!inventory) {
    throw new AppError(404, 'NOT_FOUND', 'Inventory record not found');
  }

  return inventory.toJSON();
}

export async function listStockMovements(productId, { page, limit }) {
  const product = await Product.findByPk(productId);
  if (!product) {
    throw new AppError(404, 'NOT_FOUND', 'Product not found');
  }

  const { rows, count } = await StockMovement.findAndCountAll({
    where: { product_id: productId },
    include: [
      {
        model: User,
        as: 'actor',
        attributes: ['id', 'name', 'role']
      }
    ],
    order: [
      ['created_at', 'DESC'],
      ['id', 'DESC']
    ],
    limit,
    offset: (page - 1) * limit
  });

  return {
    items: rows.map((row) => row.toJSON()),
    pagination: buildPagination(page, limit, count)
  };
}

export async function updateReorderLevel(productId, { reorder_level }) {
  await sequelize.transaction(async (transaction) => {
    const inventory = await Inventory.findOne({
      where: { product_id: productId },
      transaction,
      lock: transaction.LOCK.UPDATE
    });

    if (!inventory) {
      throw new AppError(404, 'NOT_FOUND', 'Inventory record not found');
    }

    await inventory.update({ reorder_level }, { transaction });
  });

  return getInventoryByProductId(productId);
}

export async function adjustStock(productId, { change, reason, note, request_id }, actorId) {
  const normalizedNote = note ?? null;

  return sequelize.transaction(async (transaction) => {
    await acquireRequestLock(request_id, transaction);

    const existing = await StockMovement.findOne({
      where: { request_id },
      transaction
    });

    if (existing) {
      const sameDetails =
        existing.product_id === productId &&
        existing.change === change &&
        existing.reason === reason &&
        (existing.note ?? null) === normalizedNote &&
        existing.actor_id === actorId;

      if (!sameDetails) {
        throw new AppError(
          409,
          'IDEMPOTENCY_CONFLICT',
          'request_id was already used with different adjustment details'
        );
      }

      return {
        movement: existing.toJSON(),
        quantity_after: existing.quantity_after,
        replayed: true
      };
    }

    const inventory = await Inventory.findOne({
      where: { product_id: productId },
      transaction,
      lock: transaction.LOCK.UPDATE
    });

    if (!inventory) {
      throw new AppError(404, 'NOT_FOUND', 'Inventory record not found');
    }

    const nextQuantity = inventory.quantity + change;

    if (change < 0 && nextQuantity < 0) {
      throw new AppError(
        400,
        'INSUFFICIENT_STOCK',
        'Manual stock adjustment cannot reduce quantity below zero'
      );
    }

    if (!Number.isSafeInteger(nextQuantity) || nextQuantity > PG_INT32_MAX) {
      throw new AppError(
        400,
        'QUANTITY_OUT_OF_RANGE',
        'Resulting stock quantity exceeds integer range'
      );
    }

    await inventory.update({ quantity: nextQuantity }, { transaction });

    const movement = await StockMovement.create(
      {
        product_id: productId,
        change,
        quantity_after: nextQuantity,
        reason,
        note: normalizedNote,
        actor_id: actorId,
        request_id
      },
      { transaction }
    );

    return {
      movement: movement.toJSON(),
      quantity_after: movement.quantity_after,
      replayed: false
    };
  });
}
