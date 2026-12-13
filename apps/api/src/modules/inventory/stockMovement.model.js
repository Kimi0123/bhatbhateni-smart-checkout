import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../../db/index.js';
import { Product } from '../catalogue/product.model.js';
import { User } from '../users/user.model.js';

export const STOCK_MOVEMENT_REASONS = Object.freeze(['restock', 'correction', 'damage', 'sale']);
export const ADMIN_ADJUSTMENT_REASONS = Object.freeze(['restock', 'correction', 'damage']);

export class StockMovement extends Model {}

StockMovement.init(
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
    change: {
      type: DataTypes.INTEGER,
      allowNull: false,
      validate: {
        isInt: true,
        notZero(value) {
          if (value === 0) {
            throw new Error('Stock movement change cannot be zero');
          }
        }
      }
    },
    quantity_after: {
      type: DataTypes.INTEGER,
      allowNull: false,
      validate: {
        isInt: true
      }
    },
    reason: {
      type: DataTypes.ENUM(...STOCK_MOVEMENT_REASONS),
      allowNull: false,
      validate: {
        isIn: [STOCK_MOVEMENT_REASONS]
      }
    },
    note: {
      type: DataTypes.TEXT,
      allowNull: true
    },
    actor_id: {
      type: DataTypes.UUID,
      allowNull: false
    },
    request_id: {
      type: DataTypes.STRING(128),
      allowNull: false,
      unique: true
    }
  },
  {
    sequelize,
    modelName: 'StockMovement',
    tableName: 'stock_movements',
    underscored: true,
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: false
  }
);

Product.hasMany(StockMovement, { foreignKey: 'product_id', as: 'stockMovements' });
StockMovement.belongsTo(Product, { foreignKey: 'product_id', as: 'product' });
StockMovement.belongsTo(User, { foreignKey: 'actor_id', as: 'actor' });
