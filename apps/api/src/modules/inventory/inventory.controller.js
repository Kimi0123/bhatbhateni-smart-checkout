import {
  adjustStock,
  getInventoryByProductId,
  listInventory,
  listLowStock,
  listStockMovements,
  updateReorderLevel
} from './inventory.service.js';

export async function getInventoryListHandler(req, res) {
  const result = await listInventory(req.validatedQuery);

  return res.status(200).json({
    status: 'ok',
    data: result
  });
}

export async function getLowStockHandler(req, res) {
  const result = await listLowStock(req.validatedQuery);

  return res.status(200).json({
    status: 'ok',
    data: result
  });
}

export async function getInventoryByProductHandler(req, res) {
  const inventory = await getInventoryByProductId(req.validatedParams.productId);

  return res.status(200).json({
    status: 'ok',
    data: {
      inventory
    }
  });
}

export async function getMovementsHandler(req, res) {
  const result = await listStockMovements(req.validatedParams.productId, req.validatedQuery);

  return res.status(200).json({
    status: 'ok',
    data: result
  });
}

export async function updateReorderLevelHandler(req, res) {
  const inventory = await updateReorderLevel(req.validatedParams.productId, req.body);

  return res.status(200).json({
    status: 'ok',
    data: {
      inventory
    }
  });
}

export async function adjustStockHandler(req, res) {
  const result = await adjustStock(req.validatedParams.productId, req.body, req.user.id);

  return res.status(200).json({
    status: 'ok',
    data: result
  });
}
