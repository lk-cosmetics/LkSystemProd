import { useCallback, useEffect, useState, useMemo, memo } from 'react';
import { 
  Eye, 
  Pencil,
  Trash2, 
  Search, 
  MoreVertical,
  FolderTree,
  Store,
  Calendar,
  Layers,
  ChevronRight,
  Package,
  Hash,
  Plus,
  Type,
  Link2,
  FileText,
  Image as ImageIcon,
  ListOrdered,
  RefreshCw,
  Globe,
  Check,
  Tag,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Trans } from '@/i18n/Trans';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Textarea } from '@/components/ui/textarea';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Checkbox } from '@/components/ui/checkbox';
import { useAuthStore } from '@/store/authStore';
import { isPlatformAdmin } from '@/hooks/useAuth';
import { 
  useCategories,
  useSalesChannels,
  useCreateCategory,
  useUpdateCategory,
  useDeleteCategory,
  useSyncCategoriesFromWooCommerce,
  usePreviewCategoriesFromWooCommerce,
  useSyncSelectedCategoriesFromWooCommerce,
  useCategoryProducts,
} from '@/hooks/queries';
import type { CategoryListItem, ProductListItem } from '@/types';
import { formatDate } from '@/i18n/format';

/** Product types with a short badge label in `categories:productTypes`. */
const PRODUCT_TYPES = ['resell_product', 'pack', 'component', 'packaging_item'] as const;
type KnownProductType = (typeof PRODUCT_TYPES)[number];
const isKnownProductType = (type: string): type is KnownProductType =>
  (PRODUCT_TYPES as readonly string[]).includes(type);

/** Fields the category API may report validation errors on (labels in `categories:apiFields`). */
const API_FIELDS = [
  'name', 'slug', 'description', 'parent', 'sales_channel', 'display_order', 'image_url', 'image',
] as const;
type ApiField = (typeof API_FIELDS)[number];
const isApiField = (field: string): field is ApiField =>
  (API_FIELDS as readonly string[]).includes(field);

/** Image upload + live preview for the category add/edit forms. */
function CategoryImageUpload({
  file,
  onFile,
  currentUrl,
}: {
  file: File | null;
  onFile: (f: File | null) => void;
  currentUrl?: string;
}) {
  const { t } = useTranslation('categories');
  const objectUrl = useMemo(() => (file ? URL.createObjectURL(file) : ''), [file]);
  useEffect(() => () => { if (objectUrl) URL.revokeObjectURL(objectUrl); }, [objectUrl]);
  const preview = objectUrl || (currentUrl ? getMediaUrl(currentUrl) || '' : '');

  return (
    <div className="space-y-2">
      <Label>{t('form.image')}</Label>
      <div className="flex items-center gap-3">
        <div className="size-16 shrink-0 rounded-lg overflow-hidden bg-l-bg-2 dark:bg-d-bg-2 border border-l-border dark:border-d-border flex items-center justify-center">
          {preview ? (
            <img src={preview} alt={t('form.imageAlt')} className="size-full object-cover" />
          ) : (
            <ImageIcon className="size-5 text-l-text-3 dark:text-d-text-3" />
          )}
        </div>
        <div className="flex-1 space-y-1">
          <Input
            type="file"
            accept="image/*"
            onChange={(e) => onFile(e.target.files?.[0] ?? null)}
            className="text-xs file:mr-2 file:rounded file:border-0 file:bg-primary/10 file:px-2 file:py-1 file:text-primary"
          />
          {file ? (
            <button
              type="button"
              onClick={() => onFile(null)}
              className="text-[11px] text-red-600 hover:underline"
            >
              {t('form.removeImage')}
            </button>
          ) : (
            <p className="text-[11px] text-l-text-3 dark:text-d-text-3">{t('form.imageHint')}</p>
          )}
        </div>
      </div>
    </div>
  );
}
import { getMediaUrl } from '@/utils/helpers';

// Memoized Category Row Component to prevent unnecessary re-renders
interface CategoryRowProps {
  category: CategoryListItem;
  isSelected: boolean;
  selectionMode: boolean;
  onToggleSelection: (id: number) => void;
  onView: (category: CategoryListItem) => void;
  onViewProducts: (category: CategoryListItem) => void;
  onEdit: (category: CategoryListItem) => void;
  onDelete: (category: CategoryListItem) => void;
}

const CategoryRow = memo(function CategoryRow({
  category,
  isSelected,
  selectionMode,
  onToggleSelection,
  onView,
  onViewProducts,
  onEdit,
  onDelete,
}: CategoryRowProps) {
  const { t } = useTranslation(['categories', 'common']);
  const handleRowClick = useCallback((e: React.MouseEvent<HTMLTableRowElement>) => {
    // Check if click is on interactive elements
    const target = e.target as HTMLElement;
    const isCheckbox = target.closest('[role="checkbox"]');
    const isButton = target.closest('button');
    const isDropdown = target.closest('[role="menu"]');
    
    // Always ignore clicks on interactive elements
    if (isCheckbox || isButton || isDropdown) return;
    
    // Samsung Gallery-style: In selection mode, toggle selection; otherwise, view details
    if (selectionMode) {
      onToggleSelection(category.id);
    } else {
      onView(category);
    }
  }, [selectionMode, category, onToggleSelection, onView]);

  const handleCheckboxClick = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
  }, []);

  const handleCheckboxChange = useCallback(() => {
    onToggleSelection(category.id);
  }, [category.id, onToggleSelection]);

  return (
    <TableRow 
      className={`group cursor-pointer hover:bg-l-bg-2/50 dark:hover:bg-d-bg-2/50 transition-all duration-150 ${isSelected ? 'bg-primary/5 hover:bg-primary/10' : ''}`}
      onClick={handleRowClick}
    >
      {/* Checkbox */}
      <TableCell className="w-12" onClick={handleCheckboxClick}>
        <div className="flex items-center justify-center p-1 -m-1 rounded hover:bg-l-bg-3 dark:hover:bg-d-bg-3 transition-colors">
          <Checkbox 
            checked={isSelected}
            onCheckedChange={handleCheckboxChange}
          />
        </div>
      </TableCell>

      {/* Category Info */}
      <TableCell>
        <div className="flex items-center gap-3">
          <div className="size-10 rounded-lg overflow-hidden bg-l-bg-2 dark:bg-d-bg-2 flex items-center justify-center border border-l-border dark:border-d-border flex-shrink-0 group-hover:border-primary/30 transition-colors">
            {category.image_url ? (
              <img 
                src={getMediaUrl(category.image_url) || ''}
                alt={category.name}
                className="size-full object-cover"
                onError={(e) => {
                  e.currentTarget.style.display = 'none';
                  e.currentTarget.nextElementSibling?.classList.remove('hidden');
                }}
              />
            ) : null}
            <FolderTree className={`size-5 text-l-text-3 dark:text-d-text-3 ${category.image_url ? 'hidden' : ''}`} />
          </div>
          <div className="min-w-0">
            <p className="font-medium truncate max-w-[200px] group-hover:text-primary transition-colors">{category.name}</p>
            <p className="text-xs text-l-text-3 dark:text-d-text-3 font-mono">{category.slug}</p>
          </div>
        </div>
      </TableCell>

      {/* Channel */}
      <TableCell>
        <div className="flex items-center gap-2 text-sm">
          <Store className="size-4 text-l-text-3 dark:text-d-text-3" />
          <span className="text-l-text-2 dark:text-d-text-2">{category.sales_channel_name}</span>
        </div>
      </TableCell>

      {/* Parent */}
      <TableCell>
        {category.parent_name ? (
          <div className="flex items-center gap-1 text-sm">
            <ChevronRight className="size-3 text-l-text-3 dark:text-d-text-3" />
            <span className="text-l-text-2 dark:text-d-text-2">{category.parent_name}</span>
          </div>
        ) : (
          <Badge variant="outline">{t('table.root')}</Badge>
        )}
      </TableCell>

      {/* Products Count — resell products first (what's sellable), total as a hint */}
      <TableCell>
        <div className="flex items-center gap-1.5">
          <Badge variant="secondary" className="gap-1" title={t('table.resellProductsHint')}>
            <Package className="size-3" />
            {category.resell_products_count ?? 0}
          </Badge>
          {(category.products_count ?? 0) > (category.resell_products_count ?? 0) && (
            <span className="text-[11px] text-l-text-3 dark:text-d-text-3">
              {t('table.totalProducts', { count: category.products_count ?? 0 })}
            </span>
          )}
        </div>
      </TableCell>

      {/* Children Count */}
      <TableCell>
        <Badge variant="outline" className="gap-1">
          <Layers className="size-3" />
          {category.children_count}
        </Badge>
      </TableCell>

      {/* Display Order */}
      <TableCell>
        <div className="flex items-center gap-1 text-sm text-l-text-2 dark:text-d-text-2">
          <Hash className="size-3" />
          {category.display_order}
        </div>
      </TableCell>

      {/* Actions */}
      <TableCell className="text-right" onClick={handleCheckboxClick}>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon-sm" className="opacity-0 group-hover:opacity-100 transition-opacity" aria-label={t('common:fields.actions')}>
              <MoreVertical className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuLabel>{t('common:fields.actions')}</DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => onView(category)}>
              <Eye className="size-4 mr-2" />
              {t('menu.viewDetails')}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onViewProducts(category)}>
              <Package className="size-4 mr-2" />
              {t('menu.viewProducts')}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => onEdit(category)}>
              <Pencil className="size-4 mr-2" />
              {t('menu.edit')}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem 
              onClick={() => onDelete(category)}
              className="text-red-600 focus:text-red-600"
            >
              <Trash2 className="size-4 mr-2" />
              {t('common:actions.delete')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </TableCell>
    </TableRow>
  );
});

interface CategoryFormData {
  id?: number;
  name: string;
  slug: string;
  description: string;
  parent: string;
  sales_channel: string;
  display_order: number;
  image_url: string;
}

const initialFormData: CategoryFormData = {
  name: '',
  slug: '',
  description: '',
  parent: '',
  sales_channel: '',
  display_order: 0,
  image_url: '',
};

export default function CategoriesPage() {
  const { t } = useTranslation(['categories', 'common']);
  const { user } = useAuthStore();

  // React Query - Fetch data with caching
  const { data: categories = [], isLoading, error: fetchError, refetch } = useCategories();
  const { data: salesChannels = [] } = useSalesChannels();

  // React Query - Mutations
  const createCategoryMutation = useCreateCategory();
  const updateCategoryMutation = useUpdateCategory();
  const deleteCategoryMutation = useDeleteCategory();
  const syncMutation = useSyncCategoriesFromWooCommerce();
  const previewMutation = usePreviewCategoriesFromWooCommerce();
  const syncSelectedMutation = useSyncSelectedCategoriesFromWooCommerce();

  // Local UI state (not server state)
  const [filteredCategories, setFilteredCategories] = useState<CategoryListItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [salesChannelFilter, setSalesChannelFilter] = useState<string>('all');
  const [parentFilter, setParentFilter] = useState<string>('all');

  // Dialog states
  const [selectedCategory, setSelectedCategory] = useState<CategoryListItem | null>(null);
  const [categoryToDelete, setCategoryToDelete] = useState<CategoryListItem | null>(null);
  const [viewDialog, setViewDialog] = useState(false);
  const [deleteDialog, setDeleteDialog] = useState(false);
  const [addDialog, setAddDialog] = useState(false);
  const [editDialog, setEditDialog] = useState(false);
  const [successDialog, setSuccessDialog] = useState(false);
  const [errorDialog, setErrorDialog] = useState(false);
  const [successMessage, setSuccessMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');

  // Form state
  const [formData, setFormData] = useState<CategoryFormData>(initialFormData);
  // Selected image file for upload (add/edit). Sent as multipart when present.
  const [imageFile, setImageFile] = useState<File | null>(null);

  // Products for the open category (detail dialog only).
  const { data: categoryProducts, isLoading: categoryProductsLoading } = useCategoryProducts(
    selectedCategory?.id,
    viewDialog && !!selectedCategory,
  );

  // Sync dialog state
  const [syncDialog, setSyncDialog] = useState(false);
  const [selectedSyncChannel, setSelectedSyncChannel] = useState<string>('');

  // WooCommerce Preview dialog state
  const [previewDialog, setPreviewDialog] = useState(false);
  const [previewData, setPreviewData] = useState<any>(null);
  const [selectedWcCategories, setSelectedWcCategories] = useState<number[]>([]);

  // Bulk selection state
  const [selectedCategories, setSelectedCategories] = useState<number[]>([]);
  const [bulkDeleteDialog, setBulkDeleteDialog] = useState(false);

  // Selection mode: Samsung Gallery-style (when items are selected, clicking rows toggles selection)
  const selectionMode = useMemo(() => selectedCategories.length > 0, [selectedCategories.length]);

  // Check if user is SuperAdmin
  const isSuperAdmin = isPlatformAdmin(user);

  // Helper function to extract error messages
  const extractErrorMessage = (error: unknown): string => {
    const defaultMsg = t('common:errors.generic');
    
    if (!error || typeof error !== 'object') {
      return defaultMsg;
    }

    const err = error as { response?: { data?: unknown }; message?: string };
    
    if (err.response?.data) {
      const data = err.response.data;
      
      if (typeof data === 'object' && data !== null && !Array.isArray(data)) {
        // Field validation errors: the messages come translated from the server.
        const fieldErrors = Object.entries(data as Record<string, unknown>)
          .flatMap(([field, messages]) => {
            const fieldName = isApiField(field)
              ? t(`apiFields.${field}`)
              : field.split('_').map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(' ');
            if (Array.isArray(messages)) {
              return messages.map(msg => t('errors.fieldMessage', { field: fieldName, message: String(msg) }));
            }
            return typeof messages === 'string'
              ? [t('errors.fieldMessage', { field: fieldName, message: messages })]
              : [];
          });

        if (fieldErrors.length > 0) {
          return `${t('errors.validation')}\n\n${fieldErrors.join('\n')}`;
        }
        
        const dataObj = data as { detail?: string; message?: string };
        return dataObj.detail ?? dataObj.message ?? defaultMsg;
      }
      
      if (typeof data === 'string') return data;
    }
    
    // axios' own (untranslated) messages
    if (err.message?.includes('Network Error')) return t('common:errors.network');
    if (err.message?.includes('timeout')) return t('errors.timeout');
    
    return err.message ?? defaultMsg;
  };

  // Fetch categories and related data
  useEffect(() => {
    // React Query handles data fetching automatically
  }, []);

  // Get unique parent categories for filter
  const parentCategories = categories.filter(cat => cat.parent === null);

  // Filter categories
  useEffect(() => {
    let filtered = categories;

    // Search filter
    if (searchQuery) {
      const query = searchQuery.toLowerCase();
      filtered = filtered.filter(
        (category) =>
          category.name.toLowerCase().includes(query) ||
          category.slug.toLowerCase().includes(query) ||
          category.sales_channel_name.toLowerCase().includes(query) ||
          category.description.toLowerCase().includes(query)
      );
    }

    // Sales channel filter
    if (salesChannelFilter !== 'all') {
      filtered = filtered.filter((category) => category.sales_channel === Number(salesChannelFilter));
    }

    // Parent filter
    if (parentFilter === 'root') {
      filtered = filtered.filter((category) => category.parent === null);
    } else if (parentFilter !== 'all') {
      filtered = filtered.filter((category) => category.parent === Number(parentFilter));
    }

    setFilteredCategories(filtered);
  }, [searchQuery, salesChannelFilter, parentFilter, categories]);

  // Action handlers
  const navigate = useNavigate();
  // Drill-down: open the Products page filtered to this category.
  const handleViewProducts = useCallback(
    (category: CategoryListItem) => navigate(`/dashboard/products?category=${category.id}`),
    [navigate],
  );
  const handleView = useCallback((category: CategoryListItem) => {
    setSelectedCategory(category);
    setViewDialog(true);
  }, []);

  const handleAdd = useCallback(() => {
    setFormData(initialFormData);
    setImageFile(null);
    setAddDialog(true);
  }, []);

  const handleEdit = useCallback((category: CategoryListItem) => {
    setFormData({
      id: category.id,
      name: category.name,
      slug: category.slug,
      description: category.description,
      parent: category.parent ? String(category.parent) : '',
      sales_channel: String(category.sales_channel),
      display_order: category.display_order,
      image_url: category.image_url || '',
    });
    setImageFile(null);
    setEditDialog(true);
  }, []);

  const handleDelete = useCallback((category: CategoryListItem) => {
    setCategoryToDelete(category);
    setDeleteDialog(true);
  }, []);

  const handleFormChange = (field: keyof CategoryFormData, value: string | number) => {
    setFormData(prev => ({ ...prev, [field]: value }));
  };

  // Generate slug from name
  const generateSlug = (name: string) => {
    let slug = name.toLowerCase();
    // Remove non-word characters except spaces and hyphens
    slug = slug.split('').filter(c => /[\w\s-]/.test(c)).join('');
    // Replace spaces and underscores with hyphens
    slug = slug.split(/[\s_]+/).join('-');
    // Remove leading/trailing hyphens
    while (slug.startsWith('-')) slug = slug.slice(1);
    while (slug.endsWith('-')) slug = slug.slice(0, -1);
    // Replace multiple hyphens with single hyphen
    slug = slug.split(/-+/).join('-');
    return slug;
  };

  const handleNameChange = (value: string) => {
    handleFormChange('name', value);
    // Auto-generate slug only when adding new category
    if (!formData.id) {
      handleFormChange('slug', generateSlug(value));
    }
  };

  const handleAddCategory = async () => {
    if (!formData.name.trim() || !formData.sales_channel) {
      setErrorMessage(t('form.requiredNameChannel'));
      setErrorDialog(true);
      return;
    }

    try {
      const parentId = formData.parent && formData.parent !== 'none' ? Number(formData.parent) : null;
      if (imageFile) {
        // Multipart: send every field as a string + the image file.
        const fd = new FormData();
        fd.append('wc_category_id', '0');
        fd.append('sales_channel', String(Number(formData.sales_channel)));
        fd.append('name', formData.name.trim());
        fd.append('slug', formData.slug || generateSlug(formData.name));
        fd.append('description', formData.description || '');
        if (parentId !== null) fd.append('parent', String(parentId));
        fd.append('display_order', String(formData.display_order ?? 0));
        fd.append('image', imageFile);
        await createCategoryMutation.mutateAsync(fd);
      } else {
        await createCategoryMutation.mutateAsync({
          wc_category_id: 0,
          sales_channel: Number(formData.sales_channel),
          name: formData.name.trim(),
          slug: formData.slug || generateSlug(formData.name),
          description: formData.description,
          parent: parentId,
          display_order: formData.display_order,
          image_url: formData.image_url || undefined,
        });
      }
      setSuccessMessage(t('feedback.created'));
      setSuccessDialog(true);
      setAddDialog(false);
      setFormData(initialFormData);
      setImageFile(null);
    } catch (err) {
      console.error('Error creating category:', err);
      setAddDialog(false);
      setErrorMessage(extractErrorMessage(err));
      setErrorDialog(true);
    }
  };

  const handleSaveEdit = async () => {
    if (!formData.id || !formData.name.trim()) {
      setErrorMessage(t('form.requiredFields'));
      setErrorDialog(true);
      return;
    }

    try {
      const parentId = formData.parent && formData.parent !== 'none' ? Number(formData.parent) : null;
      if (imageFile) {
        // Multipart PUT: include the full record (incl. sales_channel) + image.
        const fd = new FormData();
        fd.append('sales_channel', String(Number(formData.sales_channel)));
        fd.append('name', formData.name.trim());
        fd.append('slug', formData.slug || generateSlug(formData.name));
        fd.append('description', formData.description || '');
        if (parentId !== null) fd.append('parent', String(parentId));
        fd.append('display_order', String(formData.display_order ?? 0));
        fd.append('image', imageFile);
        await updateCategoryMutation.mutateAsync({ id: formData.id, data: fd });
      } else {
        await updateCategoryMutation.mutateAsync({
          id: formData.id,
          data: {
            name: formData.name.trim(),
            slug: formData.slug,
            description: formData.description,
            parent: parentId,
            display_order: formData.display_order,
            image_url: formData.image_url || undefined,
          },
        });
      }
      setSuccessMessage(t('feedback.updated'));
      setSuccessDialog(true);
      setEditDialog(false);
      setImageFile(null);
    } catch (err) {
      console.error('Error updating category:', err);
      setEditDialog(false);
      setErrorMessage(extractErrorMessage(err));
      setErrorDialog(true);
    }
  };

  const confirmDelete = async () => {
    if (!categoryToDelete) return;

    try {
      await deleteCategoryMutation.mutateAsync(categoryToDelete.id);
      setSuccessMessage(t('feedback.deleted'));
      setSuccessDialog(true);
      setDeleteDialog(false);
    } catch (err) {
      console.error('Error deleting category:', err);
      setDeleteDialog(false);
      setErrorMessage(extractErrorMessage(err));
      setErrorDialog(true);
    }
  };

  // Bulk selection handlers - optimized with useCallback for memoized row components
  const toggleCategorySelection = useCallback((categoryId: number) => {
    setSelectedCategories(prev =>
      prev.includes(categoryId)
        ? prev.filter(id => id !== categoryId)
        : [...prev, categoryId]
    );
  }, []);

  const selectAllCategories = useCallback(() => {
    setSelectedCategories(filteredCategories.map(c => c.id));
  }, [filteredCategories]);

  const deselectAllCategories = useCallback(() => {
    setSelectedCategories([]);
  }, []);

  // Memoized set of selected category IDs for O(1) lookup
  const selectedCategoriesSet = useMemo(() => new Set(selectedCategories), [selectedCategories]);

  const handleBulkDelete = () => {
    if (selectedCategories.length === 0) return;
    setBulkDeleteDialog(true);
  };

  const confirmBulkDelete = async () => {
    if (selectedCategories.length === 0) return;
    
    try {
      let successCount = 0;
      let errorCount = 0;
      
      for (const categoryId of selectedCategories) {
        try {
          await deleteCategoryMutation.mutateAsync(categoryId);
          successCount++;
        } catch {
          errorCount++;
        }
      }
      
      setBulkDeleteDialog(false);
      setSelectedCategories([]);
      
      if (errorCount > 0) {
        setSuccessMessage(t('feedback.bulkDeletedPartial', { count: successCount, failed: errorCount }));
      } else {
        setSuccessMessage(t('feedback.bulkDeleted', { count: successCount }));
      }
      setSuccessDialog(true);
    } catch (err) {
      console.error('Error during bulk delete:', err);
      setBulkDeleteDialog(false);
      setErrorMessage(extractErrorMessage(err));
      setErrorDialog(true);
    }
  };

  // Sync handler
  const handleSync = async () => {
    // Open sync dialog to let user select a channel
    setSyncDialog(true);
  };

  const handleConfirmSync = async () => {
    if (!selectedSyncChannel) {
      setErrorMessage(t('sync.selectChannel'));
      setErrorDialog(true);
      return;
    }

    try {
      await syncMutation.mutateAsync(Number(selectedSyncChannel));
      setSuccessMessage(t('sync.synced'));
      setSuccessDialog(true);
      setSyncDialog(false);
      setSelectedSyncChannel('');
    } catch (err) {
      console.error('Error syncing categories:', err);
      setSyncDialog(false);
      setErrorMessage(extractErrorMessage(err));
      setErrorDialog(true);
    }
  };

  // Preview categories from WooCommerce (without saving)
  const handlePreviewCategories = async () => {
    if (!selectedSyncChannel) {
      setErrorMessage(t('sync.selectChannelFirst'));
      setErrorDialog(true);
      return;
    }

    try {
      const data = await previewMutation.mutateAsync(Number(selectedSyncChannel));
      setPreviewData(data);
      setSelectedWcCategories([]);
      setSyncDialog(false);
      setPreviewDialog(true);
    } catch (err) {
      console.error('Error fetching WooCommerce categories:', err);
      setErrorMessage(extractErrorMessage(err));
      setErrorDialog(true);
    }
  };

  // Toggle category selection for sync
  const toggleWcCategorySelection = (wcId: number) => {
    setSelectedWcCategories(prev => 
      prev.includes(wcId) 
        ? prev.filter(id => id !== wcId)
        : [...prev, wcId]
    );
  };

  // Select all categories
  const selectAllWcCategories = () => {
    if (previewData) {
      setSelectedWcCategories(previewData.categories.map((c: any) => c.wc_id));
    }
  };

  // Deselect all categories
  const deselectAllWcCategories = () => {
    setSelectedWcCategories([]);
  };

  // Sync selected categories only
  const handleSyncSelected = async () => {
    if (!previewData || selectedWcCategories.length === 0) {
      setErrorMessage(t('sync.selectAtLeastOne'));
      setErrorDialog(true);
      return;
    }

    try {
      const result = await syncSelectedMutation.mutateAsync({
        salesChannelId: previewData.sales_channel,
        wcCategoryIds: selectedWcCategories,
      });
      setSuccessMessage(
        t('sync.syncComplete', { created: result.created || 0, updated: result.updated || 0 })
      );
      setSuccessDialog(true);
      setPreviewDialog(false);
      setPreviewData(null);
      setSelectedWcCategories([]);
    } catch (err) {
      console.error('Error syncing selected categories:', err);
      setErrorMessage(extractErrorMessage(err));
      setErrorDialog(true);
    }
  };

  // Sync all categories from preview
  const handleSyncAllFromPreview = async () => {
    if (!previewData) return;

    try {
      await syncMutation.mutateAsync(previewData.sales_channel);
      setSuccessMessage(t('sync.syncedAll'));
      setSuccessDialog(true);
      setPreviewDialog(false);
      setPreviewData(null);
      setSelectedWcCategories([]);
    } catch (err) {
      console.error('Error syncing all categories:', err);
      setErrorMessage(extractErrorMessage(err));
      setErrorDialog(true);
    }
  };

  // Get WooCommerce channels only
  const wooCommerceChannels = salesChannels.filter(ch => ch.channel_type === 'WOOCOMMERCE');

  if (isLoading) {
    return (
      <div className="flex flex-1 items-center justify-center p-4">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary mx-auto mb-4"></div>
          <p className="text-l-text-2 dark:text-d-text-2">{t('page.loading')}</p>
        </div>
      </div>
    );
  }

  if (fetchError) {
    return (
      <div className="flex flex-1 items-center justify-center p-4">
        <Card className="p-8 max-w-md text-center">
          <p className="text-red-500">{fetchError instanceof Error ? fetchError.message : t('page.loadFailed')}</p>
          <Button onClick={() => refetch()} className="mt-4">
            {t('common:actions.retry')}
          </Button>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex flex-1 flex-col gap-6 p-4 lg:p-6">
      {/* Header */}
      <div className="flex flex-col gap-4">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-3xl font-bold tracking-tight">{t('page.title')}</h1>
            <p className="text-l-text-2 dark:text-d-text-2 mt-2">
              {t('page.subtitle')}
            </p>
          </div>
          <div className="flex items-center gap-3">
            <Button onClick={handleAdd} className="gap-2">
              <Plus className="size-4" />
              {t('page.add')}
            </Button>
            <Button onClick={handleSync} variant="outline" className="gap-2">
              <RefreshCw className="size-4" />
              {t('page.sync')}
            </Button>
          </div>
        </div>

        {/* Filters */}
        <Card className="p-4">
          <div className="flex flex-col md:flex-row gap-4">
            {/* Search */}
            <div className="flex-1 relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-l-text-3 dark:text-d-text-3" />
              <Input
                placeholder={t('page.searchPlaceholder')}
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="pl-10"
              />
            </div>

            {/* Sales Channel Filter */}
            {isSuperAdmin && salesChannels.length > 0 && (
              <Select value={salesChannelFilter} onValueChange={setSalesChannelFilter}>
                <SelectTrigger className="w-full md:w-[200px]">
                  <Store className="size-4 mr-2" />
                  <SelectValue placeholder={t('page.salesChannel')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t('page.allChannels')}</SelectItem>
                  {salesChannels.map((channel) => (
                    <SelectItem key={channel.id} value={String(channel.id)}>
                      {channel.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}

            {/* Parent Filter */}
            <Select value={parentFilter} onValueChange={setParentFilter}>
              <SelectTrigger className="w-full md:w-[180px]">
                <Layers className="size-4 mr-2" />
                <SelectValue placeholder={t('page.hierarchy')} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">{t('page.allCategories')}</SelectItem>
                <SelectItem value="root">{t('page.rootCategories')}</SelectItem>
                {parentCategories.map((cat) => (
                  <SelectItem key={cat.id} value={String(cat.id)}>
                    {t('page.childrenOf', { name: cat.name })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="mt-4 flex items-center gap-2 text-sm text-l-text-2 dark:text-d-text-2">
            <span>{t('page.showing', { shown: filteredCategories.length, count: categories.length })}</span>
          </div>
        </Card>

        {/* Bulk Action Bar */}
        {/* Animated Bulk Action Bar */}
        <div className={`overflow-hidden transition-all duration-300 ease-out ${selectedCategories.length > 0 ? 'max-h-24 opacity-100' : 'max-h-0 opacity-0'}`}>
          <Card className="p-4 bg-gradient-to-r from-primary/10 via-primary/5 to-transparent border-primary/30 shadow-sm">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="size-8 rounded-full bg-primary/20 flex items-center justify-center">
                  <span className="text-sm font-bold text-primary">{selectedCategories.length}</span>
                </div>
                <span className="font-medium">
                  {t('bulk.selected', { count: selectedCategories.length })}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Button 
                  variant="ghost" 
                  size="sm" 
                  onClick={deselectAllCategories}
                  className="text-l-text-2 dark:text-d-text-2 hover:text-l-text-1 dark:hover:text-d-text-1"
                >
                  {t('bulk.clearSelection')}
                </Button>
                <Button 
                  variant="destructive" 
                  size="sm" 
                  onClick={handleBulkDelete}
                  className="gap-2 shadow-sm"
                >
                  <Trash2 className="size-4" />
                  {t('bulk.deleteCount', { count: selectedCategories.length })}
                </Button>
              </div>
            </div>
          </Card>
        </div>
      </div>

      {/* Categories Table */}
      <Card className="overflow-hidden border-l-border dark:border-d-border">
        <Table>
          <TableHeader>
            <TableRow className="bg-l-bg-2/50 dark:bg-d-bg-2/50 hover:bg-l-bg-2/50 dark:hover:bg-d-bg-2/50">
              <TableHead className="w-12">
                <div className="flex items-center justify-center">
                  <Checkbox 
                    checked={selectedCategories.length === filteredCategories.length && filteredCategories.length > 0}
                    onCheckedChange={(checked) => {
                      if (checked) selectAllCategories();
                      else deselectAllCategories();
                    }}
                  />
                </div>
              </TableHead>
              <TableHead className="font-semibold">{t('table.category')}</TableHead>
              <TableHead className="font-semibold">{t('table.channel')}</TableHead>
              <TableHead className="font-semibold">{t('table.parent')}</TableHead>
              <TableHead className="font-semibold">{t('table.products')}</TableHead>
              <TableHead className="font-semibold">{t('table.children')}</TableHead>
              <TableHead className="font-semibold">{t('table.order')}</TableHead>
              <TableHead className="text-right font-semibold">{t('common:fields.actions')}</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filteredCategories.length === 0 ? (
              <TableRow>
                <TableCell colSpan={8} className="text-center py-12 text-l-text-2 dark:text-d-text-2">
                  <div className="flex flex-col items-center gap-3">
                    <FolderTree className="size-10 text-l-text-3 dark:text-d-text-3" />
                    <p>{t('table.empty')}</p>
                  </div>
                </TableCell>
              </TableRow>
            ) : (
              filteredCategories.map((category) => (
                <CategoryRow
                  key={category.id}
                  category={category}
                  isSelected={selectedCategoriesSet.has(category.id)}
                  selectionMode={selectionMode}
                  onToggleSelection={toggleCategorySelection}
                  onView={handleView}
                  onViewProducts={handleViewProducts}
                  onEdit={handleEdit}
                  onDelete={handleDelete}
                />
              ))
            )}
          </TableBody>
        </Table>
      </Card>

      {/* View Category Dialog */}
      <Dialog open={viewDialog} onOpenChange={setViewDialog}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-hidden flex flex-col">
          <DialogHeader className="pb-4 border-b">
            <DialogTitle className="flex items-center gap-2">
              <FolderTree className="size-5 text-primary" />
              {t('details.title')}
            </DialogTitle>
            <DialogDescription>{t('details.description')}</DialogDescription>
          </DialogHeader>

          {selectedCategory && (
            <div className="flex-1 overflow-y-auto space-y-6 py-4">
              {/* Hero Section */}
              <div className="flex gap-6 p-4 bg-gradient-to-r from-l-bg-2 to-transparent dark:from-d-bg-2 dark:to-transparent rounded-xl">
                <div className="size-24 rounded-xl overflow-hidden bg-white dark:bg-d-bg-3 flex items-center justify-center border-2 border-l-border dark:border-d-border flex-shrink-0 shadow-sm">
                  {selectedCategory.image_url ? (
                    <img 
                      src={getMediaUrl(selectedCategory.image_url) || ''}
                      alt={selectedCategory.name}
                      className="size-full object-cover"
                    />
                  ) : (
                    <FolderTree className="size-10 text-l-text-3 dark:text-d-text-3" />
                  )}
                </div>
                <div className="flex-1 space-y-3">
                  <h3 className="text-xl font-bold leading-tight">{selectedCategory.name}</h3>
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline" className="font-mono">/{selectedCategory.slug}</Badge>
                    <Badge variant="secondary" className="gap-1">
                      <Store className="size-3" />
                      {selectedCategory.sales_channel_name}
                    </Badge>
                  </div>
                  {selectedCategory.brand_name && (
                    <div className="flex items-center gap-2 text-sm text-l-text-2 dark:text-d-text-2">
                      <Tag className="size-4" />
                      <span>{selectedCategory.brand_name}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Description */}
              {selectedCategory.description && (
                <div className="space-y-2">
                  <h4 className="font-semibold flex items-center gap-2 text-sm text-l-text-2 dark:text-d-text-2">
                    <FileText className="size-4" />
                    {t('common:fields.description')}
                  </h4>
                  <p className="text-sm text-l-text-2 dark:text-d-text-2 bg-l-bg-2/50 dark:bg-d-bg-2/50 p-3 rounded-lg">
                    {selectedCategory.description}
                  </p>
                </div>
              )}

              {/* Info Grid */}
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                <div className="p-3 rounded-lg bg-l-bg-2/50 dark:bg-d-bg-2/50 space-y-1">
                  <p className="text-xs text-l-text-3 dark:text-d-text-3 uppercase tracking-wide">{t('details.wcId')}</p>
                  <p className="font-semibold text-primary">#{selectedCategory.wc_category_id}</p>
                </div>
                <div className="p-3 rounded-lg bg-l-bg-2/50 dark:bg-d-bg-2/50 space-y-1">
                  <p className="text-xs text-l-text-3 dark:text-d-text-3 uppercase tracking-wide">{t('details.order')}</p>
                  <p className="font-semibold">{selectedCategory.display_order}</p>
                </div>
                <div className="p-3 rounded-lg bg-l-bg-2/50 dark:bg-d-bg-2/50 space-y-1">
                  <p className="text-xs text-l-text-3 dark:text-d-text-3 uppercase tracking-wide">{t('details.parent')}</p>
                  <p className="font-medium truncate">{selectedCategory.parent_name || t('details.root')}</p>
                </div>
                <div className="p-3 rounded-lg bg-l-bg-2/50 dark:bg-d-bg-2/50 space-y-1">
                  <p className="text-xs text-l-text-3 dark:text-d-text-3 uppercase tracking-wide">{t('common:fields.company')}</p>
                  <p className="font-medium truncate">{selectedCategory.company_name}</p>
                </div>
              </div>

              {/* Statistics Section */}
              <div className="space-y-3">
                <h4 className="font-semibold flex items-center gap-2 text-sm text-l-text-2 dark:text-d-text-2">
                  <Layers className="size-4" />
                  {t('details.statistics')}
                </h4>
                <div className="grid grid-cols-3 gap-3">
                  <div className="p-4 bg-primary/5 rounded-xl text-center border border-primary/20">
                    <Package className="size-6 text-primary mx-auto mb-2" />
                    <p className="text-xs text-l-text-3 dark:text-d-text-3 mb-1">{t('details.resellProducts')}</p>
                    <p className="text-2xl font-bold text-primary">{selectedCategory.resell_products_count ?? 0}</p>
                  </div>
                  <div className="p-4 bg-l-bg-2 dark:bg-d-bg-2 rounded-xl text-center border border-l-border dark:border-d-border">
                    <Package className="size-6 text-l-text-2 dark:text-d-text-2 mx-auto mb-2" />
                    <p className="text-xs text-l-text-3 dark:text-d-text-3 mb-1">{t('details.allProducts')}</p>
                    <p className="text-2xl font-bold">{selectedCategory.products_count ?? 0}</p>
                  </div>
                  <div className="p-4 bg-l-bg-2 dark:bg-d-bg-2 rounded-xl text-center border border-l-border dark:border-d-border">
                    <FolderTree className="size-6 text-l-text-2 dark:text-d-text-2 mx-auto mb-2" />
                    <p className="text-xs text-l-text-3 dark:text-d-text-3 mb-1">{t('details.subcategories')}</p>
                    <p className="text-2xl font-bold">{selectedCategory.children_count ?? 0}</p>
                  </div>
                </div>
              </div>

              {/* Products in this category */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h4 className="font-semibold flex items-center gap-2 text-sm text-l-text-2 dark:text-d-text-2">
                    <Package className="size-4" />
                    {t('details.productsInCategory')}
                    {categoryProducts && (
                      <Badge variant="secondary" className="tabular-nums">{categoryProducts.count}</Badge>
                    )}
                  </h4>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 gap-1 text-xs text-primary shrink-0"
                    onClick={() => {
                      setViewDialog(false);
                      navigate(`/dashboard/products?category=${selectedCategory.id}`);
                    }}
                  >
                    {t('details.openInProducts')} <ChevronRight className="size-3.5" />
                  </Button>
                </div>

                {categoryProductsLoading ? (
                  <div className="space-y-2">
                    {[0, 1, 2].map((i) => (
                      <div key={i} className="h-12 rounded-lg bg-l-bg-2/60 dark:bg-d-bg-2/60 animate-pulse" />
                    ))}
                  </div>
                ) : !categoryProducts || categoryProducts.results.length === 0 ? (
                  <div className="flex flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-l-border dark:border-d-border py-8 text-center">
                    <Package className="size-6 text-l-text-3 dark:text-d-text-3" />
                    <p className="text-sm text-l-text-2 dark:text-d-text-2">{t('details.noProducts')}</p>
                    <p className="text-xs text-l-text-3 dark:text-d-text-3 max-w-xs">
                      {t('details.noProductsHint')}
                    </p>
                  </div>
                ) : (
                  <div className="rounded-xl border border-l-border dark:border-d-border divide-y divide-l-border dark:divide-d-border max-h-72 overflow-y-auto">
                    {categoryProducts.results.map((p: ProductListItem) => (
                      <div
                        key={p.id}
                        className="flex items-center gap-3 px-3 py-2.5 hover:bg-l-bg-2/50 dark:hover:bg-d-bg-2/50 transition-colors"
                      >
                        <div className="size-9 shrink-0 rounded-lg overflow-hidden bg-l-bg-2 dark:bg-d-bg-2 flex items-center justify-center border border-l-border dark:border-d-border">
                          {(p.image || p.image_url) ? (
                            <img src={p.image || p.image_url} alt={p.name} className="size-full object-cover" />
                          ) : (
                            <Package className="size-4 text-l-text-3 dark:text-d-text-3" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-medium">{p.name}</span>
                            <span
                              className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium ${
                                p.product_type === 'resell_product'
                                  ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300'
                                  : 'bg-slate-100 text-slate-600 dark:bg-slate-500/15 dark:text-slate-300'
                              }`}
                            >
                              {isKnownProductType(p.product_type)
                                ? t(`productTypes.${p.product_type}`)
                                : String(p.product_type).replace('_', ' ')}
                            </span>
                          </div>
                          <p className="truncate text-xs text-l-text-3 dark:text-d-text-3">{p.barcode || t('details.noBarcode')}</p>
                        </div>
                        <p className="shrink-0 text-sm font-semibold tabular-nums">
                          {Number(p.sales_price || 0).toFixed(3)}
                        </p>
                      </div>
                    ))}
                    {categoryProducts.count > categoryProducts.results.length && (
                      <div className="px-3 py-2 text-center text-[11px] text-l-text-3 dark:text-d-text-3">
                        {t('details.showingProducts', { shown: categoryProducts.results.length, total: categoryProducts.count })}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Timestamps */}
              <div className="flex items-center justify-between text-xs text-l-text-3 dark:text-d-text-3 pt-4 border-t">
                <div className="flex items-center gap-1.5">
                  <Calendar className="size-3.5" />
                  <span>{t('details.createdOn', { date: formatDate(selectedCategory.created_at) })}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <Calendar className="size-3.5" />
                  <span>{t('details.updatedOn', { date: formatDate(selectedCategory.updated_at) })}</span>
                </div>
              </div>
            </div>
          )}

          {/* Footer Actions */}
          {selectedCategory && (
            <div className="flex gap-3 pt-4 border-t mt-auto">
              <Button onClick={() => { setViewDialog(false); handleEdit(selectedCategory); }} className="flex-1 gap-2">
                <Pencil className="size-4" />
                {t('menu.edit')}
              </Button>
              <Button variant="outline" onClick={() => setViewDialog(false)} className="flex-1">
                {t('common:actions.close')}
              </Button>
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Add Category Dialog */}
      <Dialog open={addDialog} onOpenChange={setAddDialog}>
        <DialogContent className="max-w-lg max-h-[90vh] overflow-hidden flex flex-col">
          <DialogHeader className="pb-4 border-b">
            <DialogTitle className="flex items-center gap-2">
              <Plus className="size-5 text-primary" />
              {t('form.addTitle')}
            </DialogTitle>
            <DialogDescription>{t('form.addDescription')}</DialogDescription>
          </DialogHeader>
          <div className="flex-1 space-y-4 max-h-[65vh] overflow-y-auto pr-2 py-4">
            <div className="space-y-2">
              <Label htmlFor="add-name">{t('form.name')}</Label>
              <div className="relative">
                <Type className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-l-text-3 dark:text-d-text-3" />
                <Input
                  id="add-name"
                  value={formData.name}
                  onChange={(e) => handleNameChange(e.target.value)}
                  className="pl-10"
                  placeholder={t('form.namePlaceholder')}
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="add-slug">{t('form.slug')}</Label>
              <div className="relative">
                <Link2 className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-l-text-3 dark:text-d-text-3" />
                <Input
                  id="add-slug"
                  value={formData.slug}
                  onChange={(e) => handleFormChange('slug', e.target.value)}
                  className="pl-10"
                  placeholder={t('form.slugPlaceholder')}
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label>{t('form.salesChannel')}</Label>
              <Select value={formData.sales_channel} onValueChange={(v) => handleFormChange('sales_channel', v)}>
                <SelectTrigger>
                  <Store className="size-4 mr-2" />
                  <SelectValue placeholder={t('form.selectChannel')} />
                </SelectTrigger>
                <SelectContent>
                  {salesChannels.map((ch) => (
                    <SelectItem key={ch.id} value={String(ch.id)}>{ch.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label>{t('form.parent')}</Label>
              <Select value={formData.parent} onValueChange={(v) => handleFormChange('parent', v)}>
                <SelectTrigger>
                  <Layers className="size-4 mr-2" />
                  <SelectValue placeholder={t('form.noParent')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{t('form.noParent')}</SelectItem>
                  {categories.filter(c => !formData.id || c.id !== formData.id).map((cat) => (
                    <SelectItem key={cat.id} value={String(cat.id)}>{cat.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="add-order">{t('form.displayOrder')}</Label>
              <div className="relative">
                <ListOrdered className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-l-text-3 dark:text-d-text-3" />
                <Input
                  id="add-order"
                  type="number"
                  value={formData.display_order}
                  onChange={(e) => handleFormChange('display_order', Number(e.target.value))}
                  className="pl-10"
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="add-image">{t('form.imageUrl')}</Label>
              <div className="relative">
                <ImageIcon className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-l-text-3 dark:text-d-text-3" />
                <Input
                  id="add-image"
                  value={formData.image_url}
                  onChange={(e) => handleFormChange('image_url', e.target.value)}
                  className="pl-10"
                  placeholder="https://..."
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="add-description">{t('common:fields.description')}</Label>
              <div className="relative">
                <FileText className="absolute left-3 top-3 size-4 text-l-text-3 dark:text-d-text-3" />
                <Textarea
                  id="add-description"
                  value={formData.description}
                  onChange={(e) => handleFormChange('description', e.target.value)}
                  className="pl-10 min-h-[80px]"
                  placeholder={t('form.descriptionPlaceholder')}
                />
              </div>
            </div>

            <CategoryImageUpload file={imageFile} onFile={setImageFile} />
          </div>
          <div className="flex gap-3 pt-4 border-t">
            <Button onClick={handleAddCategory} disabled={createCategoryMutation.isPending} className="flex-1 gap-2">
              <Plus className="size-4" />
              {createCategoryMutation.isPending ? t('form.creating') : t('form.create')}
            </Button>
            <Button variant="outline" onClick={() => setAddDialog(false)} className="flex-1">
              {t('common:actions.cancel')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Edit Category Dialog */}
      <Dialog open={editDialog} onOpenChange={setEditDialog}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>{t('form.editTitle')}</DialogTitle>
            <DialogDescription>{t('form.editDescription')}</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 max-h-[65vh] overflow-y-auto pr-2">
            <div className="space-y-2">
              <Label htmlFor="edit-name">{t('form.name')}</Label>
              <div className="relative">
                <Type className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-l-text-3 dark:text-d-text-3" />
                <Input
                  id="edit-name"
                  value={formData.name}
                  onChange={(e) => handleFormChange('name', e.target.value)}
                  className="pl-10"
                  placeholder={t('form.namePlaceholder')}
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="edit-slug">{t('form.slug')}</Label>
              <div className="relative">
                <Link2 className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-l-text-3 dark:text-d-text-3" />
                <Input
                  id="edit-slug"
                  value={formData.slug}
                  onChange={(e) => handleFormChange('slug', e.target.value)}
                  className="pl-10"
                  placeholder={t('form.slugPlaceholder')}
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label>{t('form.parent')}</Label>
              <Select value={formData.parent} onValueChange={(v) => handleFormChange('parent', v)}>
                <SelectTrigger>
                  <Layers className="size-4 mr-2" />
                  <SelectValue placeholder={t('form.noParent')} />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">{t('form.noParent')}</SelectItem>
                  {categories.filter(c => c.id !== formData.id).map((cat) => (
                    <SelectItem key={cat.id} value={String(cat.id)}>{cat.name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-2">
              <Label htmlFor="edit-order">{t('form.displayOrder')}</Label>
              <div className="relative">
                <ListOrdered className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-l-text-3 dark:text-d-text-3" />
                <Input
                  id="edit-order"
                  type="number"
                  value={formData.display_order}
                  onChange={(e) => handleFormChange('display_order', Number(e.target.value))}
                  className="pl-10"
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="edit-image">{t('form.imageUrl')}</Label>
              <div className="relative">
                <ImageIcon className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-l-text-3 dark:text-d-text-3" />
                <Input
                  id="edit-image"
                  value={formData.image_url}
                  onChange={(e) => handleFormChange('image_url', e.target.value)}
                  className="pl-10"
                  placeholder={t('form.imageUrlOrUpload')}
                />
              </div>
            </div>

            <CategoryImageUpload file={imageFile} onFile={setImageFile} currentUrl={formData.image_url} />

            <div className="space-y-2">
              <Label htmlFor="edit-description">{t('common:fields.description')}</Label>
              <div className="relative">
                <FileText className="absolute left-3 top-3 size-4 text-l-text-3 dark:text-d-text-3" />
                <Textarea
                  id="edit-description"
                  value={formData.description}
                  onChange={(e) => handleFormChange('description', e.target.value)}
                  className="pl-10 min-h-[80px]"
                  placeholder={t('form.descriptionPlaceholder')}
                />
              </div>
            </div>
          </div>
          <div className="flex gap-3 pt-4 border-t">
            <Button onClick={handleSaveEdit} disabled={updateCategoryMutation.isPending} className="flex-1 gap-2">
              <Pencil className="size-4" />
              {updateCategoryMutation.isPending ? t('common:states.saving') : t('common:actions.saveChanges')}
            </Button>
            <Button variant="outline" onClick={() => setEditDialog(false)} className="flex-1">
              {t('common:actions.cancel')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <AlertDialog open={deleteDialog} onOpenChange={setDeleteDialog}>
        <AlertDialogContent className="max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-red-600">
              <Trash2 className="size-5" />
              {t('delete.title')}
            </AlertDialogTitle>
            <AlertDialogDescription className="pt-2">
              <Trans
                t={t}
                i18nKey="delete.confirm"
                values={{ name: categoryToDelete?.name ?? '' }}
                components={{ b: <strong className="text-foreground" /> }}
              />
              <br />
              <span className="text-red-500 text-sm">{t('common:confirm.irreversible')}</span>
              {categoryToDelete && categoryToDelete.children_count > 0 && (
                <span className="block mt-3 p-2 bg-amber-50 dark:bg-amber-950/30 rounded border border-amber-200 dark:border-amber-800 text-amber-700 dark:text-amber-400 text-sm">
                  {t('delete.childrenWarning', { count: categoryToDelete.children_count })}
                </span>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2">
            <AlertDialogCancel>{t('common:actions.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={confirmDelete}
              className="bg-red-600 hover:bg-red-700 gap-2"
            >
              <Trash2 className="size-4" />
              {t('delete.action')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Bulk Delete Confirmation Dialog */}
      <AlertDialog open={bulkDeleteDialog} onOpenChange={setBulkDeleteDialog}>
        <AlertDialogContent className="max-w-md">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-red-600">
              <Trash2 className="size-5" />
              {t('delete.bulkTitle', { count: selectedCategories.length })}
            </AlertDialogTitle>
            <AlertDialogDescription className="pt-2">
              <Trans
                t={t}
                i18nKey="delete.bulkConfirm"
                count={selectedCategories.length}
                components={{ b: <strong className="text-foreground" /> }}
              />
              <br />
              <span className="text-red-500 text-sm">{t('common:confirm.irreversible')}</span>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="gap-2">
            <AlertDialogCancel>{t('common:actions.cancel')}</AlertDialogCancel>
            <AlertDialogAction 
              onClick={confirmBulkDelete} 
              className="bg-red-600 hover:bg-red-700 gap-2"
            >
              <Trash2 className="size-4" />
              {t('bulk.deleteCount', { count: selectedCategories.length })}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Success Dialog */}
      <AlertDialog open={successDialog} onOpenChange={setSuccessDialog}>
        <AlertDialogContent className="max-w-sm">
          <AlertDialogHeader>
            <div className="mx-auto size-14 rounded-full bg-green-100 dark:bg-green-950 flex items-center justify-center mb-3">
              <Check className="size-7 text-green-600" />
            </div>
            <AlertDialogTitle className="text-center text-green-600 dark:text-green-500">
              {t('feedback.successTitle')}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-center">
              {successMessage}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="justify-center sm:justify-center">
            <AlertDialogAction onClick={() => setSuccessDialog(false)} className="min-w-24">
              {t('feedback.ok')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Error Dialog */}
      <AlertDialog open={errorDialog} onOpenChange={setErrorDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="text-red-600 dark:text-red-500">
              {t('feedback.errorTitle')}
            </AlertDialogTitle>
            <AlertDialogDescription className="whitespace-pre-line">
              {errorMessage}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogAction onClick={() => setErrorDialog(false)}>
              {t('feedback.ok')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Sync with WooCommerce Dialog */}
      <Dialog open={syncDialog} onOpenChange={setSyncDialog}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <RefreshCw className="size-5" />
              {t('sync.title')}
            </DialogTitle>
            <DialogDescription>
              {t('sync.description')}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            {wooCommerceChannels.length === 0 ? (
              <div className="text-center py-8">
                <Globe className="size-12 mx-auto text-l-text-3 dark:text-d-text-3 mb-4" />
                <p className="text-l-text-2 dark:text-d-text-2">{t('sync.noChannels')}</p>
                <p className="text-sm text-l-text-3 dark:text-d-text-3 mt-2">
                  {t('sync.noChannelsHint')}
                </p>
              </div>
            ) : (
              <>
                <div className="space-y-2">
                  <Label>{t('sync.store')}</Label>
                  <Select value={selectedSyncChannel} onValueChange={setSelectedSyncChannel}>
                    <SelectTrigger>
                      <Store className="size-4 mr-2" />
                      <SelectValue placeholder={t('sync.storePlaceholder')} />
                    </SelectTrigger>
                    <SelectContent>
                      {wooCommerceChannels.map((channel) => (
                        <SelectItem key={channel.id} value={String(channel.id)}>
                          <div className="flex flex-col">
                            <div className="flex items-center gap-2">
                              <span className="font-medium">{channel.name}</span>
                              <Badge variant="outline" className="text-xs">{channel.brand_name}</Badge>
                            </div>
                            {channel.wc_store_url && (
                              <span className="text-xs text-l-text-3 dark:text-d-text-3">
                                {channel.wc_store_url}
                              </span>
                            )}
                          </div>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                {selectedSyncChannel && (
                  <div className="p-4 bg-l-bg-2 dark:bg-d-bg-2 rounded-lg space-y-2">
                    <div className="flex items-center gap-2">
                      <FolderTree className="size-4 text-primary" />
                      <span className="text-sm font-medium">{t('sync.brandLabel')}</span>
                      <Badge>{wooCommerceChannels.find(ch => String(ch.id) === selectedSyncChannel)?.brand_name}</Badge>
                    </div>
                    <div className="flex items-center gap-2">
                      <Store className="size-4 text-primary" />
                      <span className="text-sm font-medium">{t('sync.storeLabel')}</span>
                      <span className="text-sm">{wooCommerceChannels.find(ch => String(ch.id) === selectedSyncChannel)?.name}</span>
                    </div>
                    {wooCommerceChannels.find(ch => String(ch.id) === selectedSyncChannel)?.wc_store_url && (
                      <div className="flex items-center gap-2">
                        <Globe className="size-4 text-primary" />
                        <span className="text-sm font-medium">{t('sync.urlLabel')}</span>
                        <span className="text-xs text-l-text-3 dark:text-d-text-3">
                          {wooCommerceChannels.find(ch => String(ch.id) === selectedSyncChannel)?.wc_store_url}
                        </span>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
          <div className="flex flex-col gap-3 pt-2 border-t">
            <div className="flex gap-3">
              <Button 
                onClick={handlePreviewCategories} 
                disabled={previewMutation.isPending || !selectedSyncChannel || wooCommerceChannels.length === 0}
                variant="outline"
                className="flex-1 gap-2"
              >
                <Eye className={`size-4 ${previewMutation.isPending ? 'animate-pulse' : ''}`} />
                {previewMutation.isPending ? t('common:states.loading') : t('sync.preview')}
              </Button>
              <Button 
                onClick={handleConfirmSync} 
                disabled={syncMutation.isPending || !selectedSyncChannel || wooCommerceChannels.length === 0}
                className="flex-1 gap-2"
              >
                <RefreshCw className={`size-4 ${syncMutation.isPending ? 'animate-spin' : ''}`} />
                {syncMutation.isPending ? t('sync.syncing') : t('sync.syncAll')}
              </Button>
            </div>
            <Button variant="ghost" onClick={() => { setSyncDialog(false); setSelectedSyncChannel(''); }} className="w-full">
              {t('common:actions.cancel')}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* WooCommerce Categories Preview Dialog */}
      <Dialog open={previewDialog} onOpenChange={setPreviewDialog}>
        <DialogContent className="max-w-4xl max-h-[90vh]">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <FolderTree className="size-5" />
              {t('preview.title', { channel: previewData?.sales_channel_name ?? '' })}
            </DialogTitle>
            <DialogDescription>
              {t('preview.description')}
            </DialogDescription>
          </DialogHeader>
          
          {previewData && (
            <>
              {/* Stats */}
              <div className="flex gap-4 py-2">
                <Badge variant="outline" className="gap-1">
                  {t('preview.total', { value: previewData.total_count })}
                </Badge>
                <Badge variant="default" className="gap-1 bg-green-600">
                  {t('preview.new', { value: previewData.new_count })}
                </Badge>
                <Badge variant="secondary" className="gap-1">
                  {t('preview.existing', { value: previewData.existing_count })}
                </Badge>
                <Badge variant="outline" className="gap-1">
                  {t('preview.selected', { value: selectedWcCategories.length })}
                </Badge>
              </div>

              {/* Selection controls */}
              <div className="flex gap-2 pb-2">
                <Button variant="outline" size="sm" onClick={selectAllWcCategories}>
                  {t('common:actions.selectAll')}
                </Button>
                <Button variant="outline" size="sm" onClick={deselectAllWcCategories}>
                  {t('preview.deselectAll')}
                </Button>
                <Button 
                  variant="outline" 
                  size="sm" 
                  onClick={() => setSelectedWcCategories(previewData.categories.filter((c: any) => !c.exists_locally).map((c: any) => c.wc_id))}
                >
                  {t('preview.selectNewOnly')}
                </Button>
              </div>

              {/* Categories list */}
              <div className="h-[400px] overflow-auto border rounded-lg">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-12">
                        <Checkbox 
                          checked={selectedWcCategories.length === previewData.categories.length}
                          onCheckedChange={(checked) => {
                            if (checked) selectAllWcCategories();
                            else deselectAllWcCategories();
                          }}
                        />
                      </TableHead>
                      <TableHead>{t('table.category')}</TableHead>
                      <TableHead>{t('preview.slug')}</TableHead>
                      <TableHead>{t('table.products')}</TableHead>
                      <TableHead>{t('table.parent')}</TableHead>
                      <TableHead>{t('common:fields.status')}</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {previewData.categories.map((category: any) => (
                      <TableRow 
                        key={category.wc_id}
                        className={selectedWcCategories.includes(category.wc_id) ? 'bg-primary/10' : ''}
                      >
                        <TableCell>
                          <Checkbox 
                            checked={selectedWcCategories.includes(category.wc_id)}
                            onCheckedChange={() => toggleWcCategorySelection(category.wc_id)}
                          />
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-3">
                            {category.image ? (
                              <img 
                                src={getMediaUrl(category.image) || ''}
                                alt={category.name}
                                className="size-10 object-cover rounded"
                              />
                            ) : (
                              <div className="size-10 bg-l-bg-2 dark:bg-d-bg-2 rounded flex items-center justify-center">
                                <FolderTree className="size-5 text-l-text-3 dark:text-d-text-3" />
                              </div>
                            )}
                            <div>
                              <p className="font-medium">{category.name}</p>
                              {category.description && (
                                <p className="text-xs text-l-text-3 dark:text-d-text-3 line-clamp-1">
                                  {/* Strip HTML tags */}
                                  {category.description.split(/<[^>]*>/).join('')}
                                </p>
                              )}
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="text-sm text-l-text-2 dark:text-d-text-2">
                          {category.slug}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline">{category.count}</Badge>
                        </TableCell>
                        <TableCell>
                          {category.parent_id > 0 ? (
                            <Badge variant="secondary">
                              {previewData.categories.find((c: any) => c.wc_id === category.parent_id)?.name || `#${category.parent_id}`}
                            </Badge>
                          ) : (
                            <span className="text-sm text-l-text-3 dark:text-d-text-3">{t('table.root')}</span>
                          )}
                        </TableCell>
                        <TableCell>
                          {category.exists_locally ? (
                            <Badge variant="secondary" className="text-xs">{t('preview.exists')}</Badge>
                          ) : (
                            <Badge variant="default" className="text-xs bg-green-600">{t('preview.newBadge')}</Badge>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>

              {/* Action buttons */}
              <div className="flex gap-3 pt-4 border-t">
                <Button 
                  onClick={handleSyncSelected}
                  disabled={syncSelectedMutation.isPending || selectedWcCategories.length === 0}
                  className="flex-1 gap-2"
                >
                  <RefreshCw className={`size-4 ${syncSelectedMutation.isPending ? 'animate-spin' : ''}`} />
                  {syncSelectedMutation.isPending ? t('sync.syncing') : t('preview.syncSelected', { count: selectedWcCategories.length })}
                </Button>
                <Button 
                  onClick={handleSyncAllFromPreview}
                  disabled={syncMutation.isPending}
                  variant="outline"
                  className="flex-1 gap-2"
                >
                  <RefreshCw className={`size-4 ${syncMutation.isPending ? 'animate-spin' : ''}`} />
                  {t('preview.syncAll', { count: previewData.total_count })}
                </Button>
                <Button 
                  variant="ghost" 
                  onClick={() => { setPreviewDialog(false); setPreviewData(null); setSelectedWcCategories([]); }}
                >
                  {t('common:actions.cancel')}
                </Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
