import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../../db/index.js';
import { Product } from '../catalogue/product.model.js';

export const INVENTORY_REORDER_LEVEL_MAX = 1_000_000;

export class Inventory extends Model {}

Inventory.init(
  {
    id: {
      type: DataTypes.UUID,
      primaryKey: true,
      allowNull: false,
      defaultValue: DataTypes.UUIDV4
    },
    product_id: {
      type: DataTypes.UUID,
      allowNull: false,
      unique: true
    },
    quantity: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
      validate: {
        isInt: true
      }
    },
    reorder_level: {
      type: DataTypes.INTEGER,
      allowNull: false,
      defaultValue: 0,
      validate: {
        isInt: true,
        min: 0,
        max: INVENTORY_REORDER_LEVEL_MAX
      }
    }
  },
  {
    sequelize,
    modelName: 'Inventory',
    tableName: 'inventory',
    underscored: true,
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at'
  }
);

Product.hasOne(Inventory, { foreignKey: 'product_id', as: 'inventory' });
Inventory.belongsTo(Product, { foreignKey: 'product_id', as: 'product' });
