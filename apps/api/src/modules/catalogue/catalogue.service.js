import { Op, UniqueConstraintError } from 'sequelize';
import { sequelize } from '../../db/index.js';
import { AppError } from '../../utils/AppError.js';
import { Inventory } from '../inventory/inventory.model.js';
import { Category } from './category.model.js';
import { Product } from './product.model.js';
import { ProductCode } from './productCode.model.js';

export function escapeLikePattern(value) {
  return value.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_');
}

function mapCatalogueUniqueError(error) {
  if (!(error instanceof UniqueConstraintError)) {
    return error;
  }

  const constraint = error.original?.constraint;

  if (constraint === 'categories_name_lower_unique') {
    return new AppError(409, 'CATEGORY_ALREADY_EXISTS', 'A category with this name already exists');
  }

  if (constraint === 'products_sku_key' || constraint === 'products_sku_upper_unique') {
    return new AppError(409, 'SKU_ALREADY_EXISTS', 'A product with this SKU already exists');
  }

  if (constraint === 'product_codes_code_key') {
    return new AppError(
      409,
      'CODE_ALREADY_EXISTS',
      'A product code with this value already exists'
    );
  }

  return error;
}

function ensureAdminForInactive(includeInactive, currentUser) {
  if (includeInactive && currentUser?.role !== 'admin') {
    throw new AppError(403, 'FORBIDDEN', 'You do not have permission to access inactive records');
  }
}

function buildPagination(page, limit, total) {
  return {
    page,
    limit,
    total,
    total_pages: total === 0 ? 0 : Math.ceil(total / limit)
  };
}

function productIncludes({ activeCategoryOnly }) {
  return [
    {
      model: Category,
      as: 'category',
      required: true,
      ...(activeCategoryOnly ? { where: { is_active: true } } : {})
    },
    {
      model: ProductCode,
      as: 'codes',
      separate: true,
      order: [
        ['code', 'ASC'],
        ['id', 'ASC']
      ]
    }
  ];
}

export async function listCategories({ page, limit, search, include_inactive }, currentUser) {
  ensureAdminForInactive(include_inactive, currentUser);

  const where = {};
  if (!include_inactive) {
    where.is_active = true;
  }
  if (search && search.length > 0) {
    where.name = { [Op.iLike]: `%${escapeLikePattern(search)}%` };
  }

  const { rows, count } = await Category.findAndCountAll({
    where,
    order: [
      ['name', 'ASC'],
      ['id', 'ASC']
    ],
    limit,
    offset: (page - 1) * limit
  });

  return {
    items: rows.map((row) => row.toJSON()),
    pagination: buildPagination(page, limit, count)
  };
}

export async function getCategoryById(id, currentUser) {
  const category = await Category.findByPk(id);

  if (!category || (!category.is_active && currentUser?.role !== 'admin')) {
    throw new AppError(404, 'NOT_FOUND', 'Category not found');
  }

  return category.toJSON();
}

export async function createCategory({ name, is_active }) {
  try {
    const category = await Category.create({
      name,
      is_active: is_active ?? true
    });

    return category.toJSON();
  } catch (error) {
    throw mapCatalogueUniqueError(error);
  }
}

export async function updateCategory(id, updates) {
  const category = await Category.findByPk(id);
  if (!category) {
    throw new AppError(404, 'NOT_FOUND', 'Category not found');
  }

  try {
    await category.update(updates);
    return category.toJSON();
  } catch (error) {
    throw mapCatalogueUniqueError(error);
  }
}

export async function listProducts(
  { page, limit, search, category_id, include_inactive },
  currentUser
) {
  ensureAdminForInactive(include_inactive, currentUser);

  const where = {};
  if (!include_inactive) {
    where.is_active = true;
  }
  if (category_id) {
    where.category_id = category_id;
  }
  if (search && search.length > 0) {
    where.name = { [Op.iLike]: `%${escapeLikePattern(search)}%` };
  }

  const { rows, count } = await Product.findAndCountAll({
    where,
    include: productIncludes({ activeCategoryOnly: !include_inactive }),
    distinct: true,
    order: [
      ['name', 'ASC'],
      ['id', 'ASC']
    ],
    limit,
    offset: (page - 1) * limit
  });

  return {
    items: rows.map((row) => row.toJSON()),
    pagination: buildPagination(page, limit, count)
  };
}

export async function getProductById(id, currentUser) {
  const isAdmin = currentUser?.role === 'admin';
  const product = await Product.findByPk(id, {
    include: productIncludes({ activeCategoryOnly: false })
  });

  if (!product || (!isAdmin && (!product.is_active || !product.category?.is_active))) {
    throw new AppError(404, 'NOT_FOUND', 'Product not found');
  }

  return product.toJSON();
}

export async function findProductByCode(code, { transaction, includeCodes = false } = {}) {
  const productInclude = [
    {
      model: Category,
      as: 'category',
      required: true
    }
  ];

  if (includeCodes) {
    productInclude.push({
      model: ProductCode,
      as: 'codes',
      separate: true,
      order: [
        ['code', 'ASC'],
        ['id', 'ASC']
      ]
    });
  }

  const matchedCode = await ProductCode.findOne({
    where: { code },
    include: [
      {
        model: Product,
        as: 'product',
        required: true,
        include: productInclude
      }
    ],
    ...(transaction ? { transaction } : {})
  });

  if (!matchedCode || !matchedCode.product) {
    return null;
  }

  return matchedCode.product.toJSON();
}

export async function getActiveProductByCode(code) {
  const product = await findProductByCode(code, { includeCodes: true });

  if (!product || !product.is_active || !product.category?.is_active) {
    throw new AppError(404, 'NOT_FOUND', 'Product not found');
  }

  return product;
}

export async function createProduct(data) {
  const productId = await sequelize.transaction(async (transaction) => {
    const category = await Category.findByPk(data.category_id, { transaction });
    if (!category) {
      throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Category not found');
    }

    try {
      const product = await Product.create(
        {
          category_id: data.category_id,
          sku: data.sku,
          name: data.name,
          description: data.description ?? null,
          price_paisa: data.price_paisa,
          weight_grams: data.weight_grams,
          is_active: data.is_active ?? true
        },
        { transaction }
      );

      await ProductCode.bulkCreate(
        data.codes.map((item) => ({
          product_id: product.id,
          code: item.code,
          type: item.type
        })),
        { transaction, validate: true }
      );

      await Inventory.create(
        {
          product_id: product.id,
          quantity: 0,
          reorder_level: 0
        },
        { transaction }
      );

      return product.id;
    } catch (error) {
      throw mapCatalogueUniqueError(error);
    }
  });

  const created = await Product.findByPk(productId, {
    include: productIncludes({ activeCategoryOnly: false })
  });

  return created.toJSON();
}

export async function updateProduct(id, data) {
  await sequelize.transaction(async (transaction) => {
    const product = await Product.findByPk(id, {
      transaction,
      lock: transaction.LOCK.UPDATE
    });
    if (!product) {
      throw new AppError(404, 'NOT_FOUND', 'Product not found');
    }

    if (data.category_id !== undefined) {
      const category = await Category.findByPk(data.category_id, { transaction });
      if (!category) {
        throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Category not found');
      }
    }

    const { codes, ...productFields } = data;

    try {
      if (Object.keys(productFields).length > 0) {
        await product.update(productFields, { transaction });
      }

      if (codes !== undefined) {
        await ProductCode.destroy({
          where: { product_id: product.id },
          transaction
        });

        await ProductCode.bulkCreate(
          codes.map((item) => ({
            product_id: product.id,
            code: item.code,
            type: item.type
          })),
          { transaction, validate: true }
        );
      }
    } catch (error) {
      throw mapCatalogueUniqueError(error);
    }
  });

  const updated = await Product.findByPk(id, {
    include: productIncludes({ activeCategoryOnly: false })
  });

  return updated.toJSON();
}
