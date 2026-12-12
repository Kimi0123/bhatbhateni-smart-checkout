import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../../db/index.js';

export const USER_ROLES = Object.freeze(['customer', 'staff', 'admin']);
export const NAME_MAX_LENGTH = 120;
export const EMAIL_MAX_LENGTH = 255;

export class User extends Model {
  toJSON() {
    const values = { ...this.get() };
    delete values.password_hash;
    return values;
  }
}

User.init(
  {
    id: {
      type: DataTypes.UUID,
      primaryKey: true,
      allowNull: false,
      defaultValue: DataTypes.UUIDV4
    },
    name: {
      type: DataTypes.STRING(NAME_MAX_LENGTH),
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
          msg: 'Name cannot be blank'
        },
        len: {
          args: [1, NAME_MAX_LENGTH],
          msg: `Name must be between 1 and ${NAME_MAX_LENGTH} characters`
        }
      }
    },
    email: {
      type: DataTypes.STRING(EMAIL_MAX_LENGTH),
      allowNull: false,
      unique: true,
      set(value) {
        if (typeof value === 'string') {
          this.setDataValue('email', value.trim().toLowerCase());
          return;
        }
        this.setDataValue('email', value);
      },
      validate: {
        notEmpty: {
          msg: 'Email is required'
        },
        len: {
          args: [1, EMAIL_MAX_LENGTH],
          msg: `Email must be at most ${EMAIL_MAX_LENGTH} characters`
        },
        isEmail: {
          msg: 'Email must be a valid email address'
        }
      }
    },
    password_hash: {
      type: DataTypes.STRING(255),
      allowNull: false,
      validate: {
        notEmpty: {
          msg: 'Password hash is required'
        }
      }
    },
    role: {
      type: DataTypes.ENUM(...USER_ROLES),
      allowNull: false,
      defaultValue: 'customer',
      validate: {
        isIn: {
          args: [USER_ROLES],
          msg: `Role must be one of: ${USER_ROLES.join(', ')}`
        }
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
    modelName: 'User',
    tableName: 'users',
    underscored: true,
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    defaultScope: {
      attributes: {
        exclude: ['password_hash']
      }
    }
  }
);
