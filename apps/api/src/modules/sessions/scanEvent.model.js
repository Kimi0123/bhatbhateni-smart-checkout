import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../../db/index.js';
import { Product } from '../catalogue/product.model.js';
import { ShoppingSession } from './shoppingSession.model.js';

export const SCAN_SOURCES = Object.freeze(['camera', 'manual']);
export const SCAN_OUTCOMES = Object.freeze([
  'added',
  'confirm_duplicate',
  'unknown_code',
  'product_unavailable',
  'quantity_limit'
]);

export const SCAN_CLIENT_EVENT_ID_MAX_LENGTH = 64;
export const SCAN_CLIENT_EVENT_ID_PATTERN = /^[A-Za-z0-9_-]+$/;
export const SCAN_CODE_MAX_LENGTH = 128;
export const SCAN_DUPLICATE_WINDOW_SECONDS = 3;
export const SESSION_SCAN_MAX_EVENTS = 500;

export class ScanEvent extends Model {}

ScanEvent.init(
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
    client_event_id: {
      type: DataTypes.STRING(SCAN_CLIENT_EVENT_ID_MAX_LENGTH),
      allowNull: false,
      validate: {
        is: SCAN_CLIENT_EVENT_ID_PATTERN,
        len: [1, SCAN_CLIENT_EVENT_ID_MAX_LENGTH]
      }
    },
    code: {
      type: DataTypes.TEXT,
      allowNull: false
    },
    source: {
      type: DataTypes.STRING(16),
      allowNull: false,
      validate: {
        isIn: [SCAN_SOURCES]
      }
    },
    outcome: {
      type: DataTypes.STRING(32),
      allowNull: false,
      validate: {
        isIn: [SCAN_OUTCOMES]
      }
    },
    product_id: {
      type: DataTypes.UUID,
      allowNull: true
    },
    confirm_duplicate: {
      type: DataTypes.BOOLEAN,
      allowNull: false,
      defaultValue: false
    }
  },
  {
    sequelize,
    modelName: 'ScanEvent',
    tableName: 'scan_events',
    underscored: true,
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: false
  }
);

ShoppingSession.hasMany(ScanEvent, { foreignKey: 'session_id', as: 'scanEvents' });
ScanEvent.belongsTo(ShoppingSession, { foreignKey: 'session_id', as: 'session' });

Product.hasMany(ScanEvent, { foreignKey: 'product_id', as: 'scanEvents' });
ScanEvent.belongsTo(Product, { foreignKey: 'product_id', as: 'product' });
