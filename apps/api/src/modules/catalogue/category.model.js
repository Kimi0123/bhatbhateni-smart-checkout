import { DataTypes, Model } from 'sequelize';
import { sequelize } from '../../db/index.js';

export const CATEGORY_NAME_MAX_LENGTH = 100;

export class Category extends Model {}

Category.init(
  {
    id: {
      type: DataTypes.UUID,
      primaryKey: true,
      allowNull: false,
      defaultValue: DataTypes.UUIDV4
    },
    name: {
      type: DataTypes.STRING(CATEGORY_NAME_MAX_LENGTH),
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
          msg: 'Category name cannot be blank'
        },
        len: {
          args: [1, CATEGORY_NAME_MAX_LENGTH],
          msg: `Category name must be between 1 and ${CATEGORY_NAME_MAX_LENGTH} characters`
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
    modelName: 'Category',
    tableName: 'categories',
    underscored: true,
    timestamps: true,
    createdAt: 'created_at',
    updatedAt: 'updated_at'
  }
);
