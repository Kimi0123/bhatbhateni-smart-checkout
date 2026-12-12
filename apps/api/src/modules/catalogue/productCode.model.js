import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../../db/index.js';
import { Product } from './product.model.js';

export const PRODUCT_CODE_TYPES = Object.freeze(['barcode', 'qr']);
export const PRODUCT_CODE_MIN_COUNT = 1;
export const PRODUCT_CODE_MAX_COUNT = 5;
export const PRODUCT_CODE_MAX_LENGTH = 128;
export const BARCODE_REGEX = /^\d{8,14}$/;
export const QR_CODE_REGEX = /^[A-Za-z0-9._~-]+$/;

export class ProductCode extends Model {}

ProductCode.init(
  {
    id: {
      type: DataTypes.UUID,
      primaryKey: true,
      allowNull: false,
      defaultValue: DataTypes.UUIDV4
    },
    product_id: {
      type: DataTypes.UUID,
      allowNull: false
    },
    code: {
      type: DataTypes.TEXT,
      allowNull: false,
      unique: true,
      set(value) {
        if (typeof value === 'string') {
          this.setDataValue('code', value.trim());
          return;
        }
        this.setDataValue('code', value);
      },
      validate: {
        notEmpty: {
          msg: 'Code cannot be blank'
        }
      }
    },
    type: {
      type: DataTypes.ENUM(...PRODUCT_CODE_TYPES),
      allowNull: false,
      validate: {
        isIn: {
          args: [PRODUCT_CODE_TYPES],
          msg: `Type must be one of: ${PRODUCT_CODE_TYPES.join(', ')}`
        }
      }
    }
  },
  {
    sequelize,
    modelName: 'ProductCode',
    tableName: 'product_codes',
    underscored: true,
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at'
  }
);

Product.hasMany(ProductCode, { foreignKey: 'product_id', as: 'codes' });
ProductCode.belongsTo(Product, { foreignKey: 'product_id', as: 'product' });
