import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../../db/index.js';
import { Product } from '../catalogue/product.model.js';
import { ShoppingSession } from './shoppingSession.model.js';

export const CART_ITEM_MIN_QUANTITY = 1;
export const CART_ITEM_MAX_QUANTITY = 50;

export class CartItem extends Model {}

CartItem.init(
  {
    id: {
      type: DataTypes.UUID,
      primaryKey: true,
      allowNull: false,
      defaultValue: DataTypes.UUIDV4
    },
    session_id: {
      type: DataTypes.UUID,
      allowNull: false
    },
    product_id: {
      type: DataTypes.UUID,
      allowNull: false
    },
    quantity: {
      type: DataTypes.INTEGER,
      allowNull: false,
      validate: {
        isInt: true,
        min: CART_ITEM_MIN_QUANTITY,
        max: CART_ITEM_MAX_QUANTITY
      }
    }
  },
  {
    sequelize,
    modelName: 'CartItem',
    tableName: 'cart_items',
    underscored: true,
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at'
  }
);

ShoppingSession.hasMany(CartItem, { foreignKey: 'session_id', as: 'cartItems' });
CartItem.belongsTo(ShoppingSession, { foreignKey: 'session_id', as: 'session' });

Product.hasMany(CartItem, { foreignKey: 'product_id', as: 'cartItems' });
CartItem.belongsTo(Product, { foreignKey: 'product_id', as: 'product' });
