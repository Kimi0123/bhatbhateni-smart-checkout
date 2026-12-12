import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../../db/index.js';
import { Category } from './category.model.js';

export const PRODUCT_SKU_MAX_LENGTH = 64;
export const PRODUCT_NAME_MAX_LENGTH = 160;
export const PRODUCT_DESCRIPTION_MAX_LENGTH = 2000;
export const PRODUCT_PRICE_MAX_PAISA = 100_000_000;
export const PRODUCT_WEIGHT_MAX_GRAMS = 1_000_000;

export class Product extends Model {}

Product.init(
  {
    id: {
      type: DataTypes.UUID,
      primaryKey: true,
      allowNull: false,
      defaultValue: DataTypes.UUIDV4
    },
    category_id: {
      type: DataTypes.UUID,
      allowNull: false
    },
    sku: {
      type: DataTypes.STRING(PRODUCT_SKU_MAX_LENGTH),
      allowNull: false,
      unique: true,
      set(value) {
        if (typeof value === 'string') {
          this.setDataValue('sku', value.trim().toUpperCase());
          return;
        }
        this.setDataValue('sku', value);
      },
      validate: {
        notEmpty: {
          msg: 'SKU cannot be blank'
        },
        len: {
          args: [1, PRODUCT_SKU_MAX_LENGTH],
          msg: `SKU must be between 1 and ${PRODUCT_SKU_MAX_LENGTH} characters`
        }
      }
    },
    name: {
      type: DataTypes.STRING(PRODUCT_NAME_MAX_LENGTH),
      allowNull: false,
      set(value) {
        if (typeof value === 'string') {
          this.setDataValue('name', value.trim());
          return;
        }
        this.setDataValue('name', value);
      },
      validate: {
        notEmpty: {
          msg: 'Product name cannot be blank'
        },
        len: {
          args: [1, PRODUCT_NAME_MAX_LENGTH],
          msg: `Product name must be between 1 and ${PRODUCT_NAME_MAX_LENGTH} characters`
        }
      }
    },
    description: {
      type: DataTypes.TEXT,
      allowNull: true
    },
    price_paisa: {
      type: DataTypes.INTEGER,
      allowNull: false,
      validate: {
        isInt: true,
        min: 1
      }
    },
    weight_grams: {
      type: DataTypes.INTEGER,
      allowNull: false,
      validate: {
        isInt: true,
        min: 1
      }
    },
    is_active: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: true
    }
  },
  {
    sequelize,
    modelName: 'Product',
    tableName: 'products',
    underscored: true,
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at'
  }
);

Category.hasMany(Product, { foreignKey: 'category_id', as: 'products' });
Product.belongsTo(Category, { foreignKey: 'category_id', as: 'category' });
