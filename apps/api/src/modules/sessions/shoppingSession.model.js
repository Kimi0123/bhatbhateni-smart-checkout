import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../../db/index.js';
import { User } from '../users/user.model.js';

export const SESSION_STATUSES = Object.freeze([
  'active',
  'checkout',
  'paid',
  'completed',
  'cancelled',
  'expired'
]);

export const OPEN_SESSION_STATUSES = Object.freeze(['active', 'checkout']);

// Single source of truth for customer session idle expiry (2 hours).
export const SESSION_IDLE_TIMEOUT_SECONDS = 2 * 60 * 60;

export class ShoppingSession extends Model {}

ShoppingSession.init(
  {
    id: {
      type: DataTypes.UUID,
      primaryKey: true,
      allowNull: false,
      defaultValue: DataTypes.UUIDV4
    },
    user_id: {
      type: DataTypes.UUID,
      allowNull: false
    },
    status: {
      type: DataTypes.STRING(32),
      allowNull: false,
      defaultValue: 'active',
      validate: {
        isIn: {
          args: [SESSION_STATUSES],
          msg: `status must be one of: ${SESSION_STATUSES.join(', ')}`
        }
      }
    },
    started_at: {
      type: DataTypes.DATE,
      allowNull: false
    },
    last_activity_at: {
      type: DataTypes.DATE,
      allowNull: false
    },
    expires_at: {
      type: DataTypes.DATE,
      allowNull: false
    },
    ended_at: {
      type: DataTypes.DATE,
      allowNull: true
    }
  },
  {
    sequelize,
    modelName: 'ShoppingSession',
    tableName: 'shopping_sessions',
    underscored: true,
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at'
  }
);

User.hasMany(ShoppingSession, { foreignKey: 'user_id', as: 'shoppingSessions' });
ShoppingSession.belongsTo(User, { foreignKey: 'user_id', as: 'user' });
