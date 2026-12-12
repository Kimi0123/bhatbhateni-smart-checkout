import {
  createCategory,
  createProduct,
  getActiveProductByCode,
  getCategoryById,
  getProductById,
  listCategories,
  listProducts,
  updateCategory,
  updateProduct
} from './catalogue.service.js';

export async function getCategoriesHandler(req, res) {
  const result = await listCategories(req.validatedQuery, req.user);

  return res.status(200).json({
    status: 'ok',
    data: result
  });
}

export async function getCategoryByIdHandler(req, res) {
  const category = await getCategoryById(req.validatedParams.id, req.user);

  return res.status(200).json({
    status: 'ok',
    data: {
      category
    }
  });
}

export async function createCategoryHandler(req, res) {
  const category = await createCategory(req.body);

  return res.status(201).json({
    status: 'ok',
    data: {
      category
    }
  });
}

export async function updateCategoryHandler(req, res) {
  const category = await updateCategory(req.validatedParams.id, req.body);

  return res.status(200).json({
    status: 'ok',
    data: {
      category
    }
  });
}

export async function getProductsHandler(req, res) {
  const result = await listProducts(req.validatedQuery, req.user);

  return res.status(200).json({
    status: 'ok',
    data: result
  });
}

export async function getProductByCodeHandler(req, res) {
  const product = await getActiveProductByCode(req.validatedParams.code);

  return res.status(200).json({
    status: 'ok',
    data: {
      product
    }
  });
}

export async function getProductByIdHandler(req, res) {
  const product = await getProductById(req.validatedParams.id, req.user);

  return res.status(200).json({
    status: 'ok',
    data: {
      product
    }
  });
}

export async function createProductHandler(req, res) {
  const product = await createProduct(req.body);

  return res.status(201).json({
    status: 'ok',
    data: {
      product
    }
  });
}

export async function updateProductHandler(req, res) {
  const product = await updateProduct(req.validatedParams.id, req.body);

  return res.status(200).json({
    status: 'ok',
    data: {
      product
    }
  });
}
