<template>
  <div
    class="asset-shell"
    :class="{ 'is-external-drag': isExternalDragOver }"
    @dragenter.prevent="handleStageDragEnter"
    @dragover.prevent="handleStageDragOver"
    @dragleave="handleStageDragLeave"
    @drop.prevent="handleStageDrop"
  >
    <!-- Single-row 52px minimalist topbar -->
    <header class="asset-topbar">
      <div class="topbar-left">
        <button
          type="button"
          class="topbar-back-btn"
          :disabled="activeNav.kind === 'all'"
          title="返回资料库根目录"
          aria-label="返回上一级"
          @click="navigateToAll"
        >
          <IconArrowLeft :size="16" :stroke-width="2" />
        </button>

        <nav class="breadcrumbs" aria-label="资料库路径">
          <button
            type="button"
            class="crumb-btn"
            :class="{ 'is-current': activeNav.kind === 'all' }"
            @click="navigateToAll"
          >
            资料库
          </button>

          <template v-if="activeNav.kind === 'subject'">
            <span class="crumb-sep" aria-hidden="true">/</span>
            <span class="crumb-current" :title="currentSubject?.name || '学科文件夹'">
              {{ currentSubject?.name || '学科文件夹' }}
            </span>
          </template>

          <template v-else-if="activeNav.kind === 'queue'">
            <span class="crumb-sep" aria-hidden="true">/</span>
            <span class="crumb-current">文件解析队列</span>
          </template>
        </nav>
      </div>

      <div class="topbar-actions">
        <label v-if="activeNav.kind !== 'queue'" class="search-box">
          <IconSearch :size="14" :stroke-width="1.9" class="search-icon" />
          <input
            v-model="searchQuery"
            type="text"
            class="search-input"
            placeholder="搜索文件或学科..."
            aria-label="搜索文件或学科"
          />
          <button
            v-if="searchQuery"
            type="button"
            class="search-clear"
            aria-label="清空搜索"
            @click="searchQuery = ''"
          >
            <IconX :size="12" :stroke-width="2.2" />
          </button>
        </label>

        <div v-if="activeNav.kind !== 'queue'" ref="sortDropdownRef" class="sort-group">
          <div class="sort-dropdown">
            <button
              type="button"
              class="sort-trigger"
              aria-haspopup="listbox"
              :aria-expanded="showSortMenu"
              aria-label="排序字段"
              @click="showSortMenu = !showSortMenu"
            >
              <span>{{ activeSortLabel }}</span>
              <IconChevronDown :size="13" :stroke-width="2" class="sort-chevron" />
            </button>
            <div v-if="showSortMenu" class="sort-menu" role="listbox" aria-label="排序方式">
              <button
                v-for="option in SORT_OPTIONS"
                :key="option.field"
                type="button"
                role="option"
                class="sort-option"
                :class="{ 'is-active': sortField === option.field }"
                :aria-selected="sortField === option.field"
                @click="selectSortField(option.field)"
              >
                <span>{{ option.label }}</span>
                <IconCheck v-if="sortField === option.field" :size="14" :stroke-width="2.2" />
              </button>
            </div>
          </div>
          <button
            type="button"
            class="sort-dir-btn"
            :title="sortAscending ? '升序' : '降序'"
            :aria-label="sortAscending ? '切换为降序' : '切换为升序'"
            @click="sortAscending = !sortAscending"
          >
            <IconSortAscending v-if="sortAscending" :size="15" :stroke-width="1.9" />
            <IconSortDescending v-else :size="15" :stroke-width="1.9" />
          </button>
        </div>

        <button
          type="button"
          class="import-btn"
          @click="openImportDialog()"
        >
          <IconPlus :size="15" :stroke-width="2.2" />
          <span>导入</span>
        </button>
      </div>
    </header>

    <!-- Main two-column explorer + right slide-over preview drawer -->
    <div class="asset-workspace">
      <aside class="asset-sidebar" aria-label="资料库导航">
        <div class="sidebar-scroll">
          <button
            type="button"
            class="nav-row"
            :class="{ 'is-active': activeNav.kind === 'all' }"
            @click="navigateToAll"
          >
            <span class="nav-row-leading">
              <IconFiles :size="16" :stroke-width="1.9" />
              <span class="nav-label">全部文件</span>
            </span>
            <span class="nav-count">{{ totalFileCount }}</span>
          </button>

          <div class="sidebar-section-title">学科文件夹</div>

          <div class="subject-nav-list">
            <button
              v-for="subject in orderedSubjects"
              :key="subject.id"
              type="button"
              class="nav-row"
              :class="{
                'is-active': activeNav.kind === 'subject' && activeNav.subjectId === subject.id,
                'is-drop-target': dragOverSubjectId === subject.id,
              }"
              @click="enterSubjectFolder(subject.id)"
              @contextmenu.prevent.stop="openFolderContextMenu($event, subject)"
              @dragover.prevent="handleSubjectDragOver($event, subject.id)"
              @dragleave="handleSubjectDragLeave(subject.id)"
              @drop.prevent.stop="handleDropOnSubject($event, subject.id)"
            >
              <span class="nav-row-leading">
                <component :is="getSubjectIconComponent(subject.icon)" :size="16" :stroke-width="1.9" />
                <span class="nav-label" :title="subject.name">{{ subject.name }}</span>
              </span>
              <span class="nav-count">{{ fileCountBySubject.get(subject.id) || 0 }}</span>
            </button>
          </div>
        </div>

        <div class="sidebar-footer">
          <button
            type="button"
            class="queue-entry-btn"
            :class="{
              'is-active': activeNav.kind === 'queue',
              'has-failed': queueStats.failed > 0,
            }"
            @click="openQueueView"
          >
            <span class="nav-row-leading">
              <IconActivity :size="16" :stroke-width="1.9" />
              <span class="nav-label">文件解析队列</span>
            </span>
            <span
              v-if="queueStats.total > 0"
              class="queue-badge"
              :class="{ 'is-failed': queueStats.failed > 0 }"
            >
              {{ queueStats.total }}
            </span>
          </button>
        </div>
      </aside>

      <main class="asset-stage" @click.self="handleStageBackgroundClick">
        <!-- Processing Queue View -->
        <div v-if="activeNav.kind === 'queue'" class="queue-stage-wrap">
          <DocumentProcessingCenter />
        </div>

        <!-- Medium-Icon Grid Explorer -->
        <div v-else class="grid-scroll" @click.self="handleStageBackgroundClick">
          <div
            v-if="visibleSubjectFolders.length === 0 && displayedFiles.length === 0"
            class="empty-stage"
            @click.self="handleStageBackgroundClick"
          >
            <div class="empty-icon-box" aria-hidden="true">
              <IconFolderOpen :size="30" :stroke-width="1.5" />
            </div>
            <p class="empty-title">{{ emptyStateTitle }}</p>
            <p class="empty-hint">{{ emptyStateHint }}</p>
            <div class="empty-actions">
              <button
                v-if="searchQuery.trim()"
                type="button"
                class="secondary-btn"
                @click="searchQuery = ''"
              >
                清除搜索条件
              </button>
              <button
                type="button"
                class="import-btn"
                @click="openImportDialog()"
              >
                <IconPlus :size="14" :stroke-width="2.2" />
                <span>导入资料文件</span>
              </button>
            </div>
          </div>

          <div
            v-else
            class="tile-grid"
            @click.self="handleStageBackgroundClick"
          >
            <!-- Subject folders in Root directory -->
            <div
              v-for="subject in visibleSubjectFolders"
              :key="`folder-${subject.id}`"
              class="explorer-tile folder-tile"
              :class="{
                'is-selected': selectedFolderId === subject.id,
                'is-drop-target': dragOverSubjectId === subject.id,
              }"
              tabindex="0"
              @click.stop="selectFolderTile(subject.id)"
              @dblclick.stop="enterSubjectFolder(subject.id)"
              @contextmenu.prevent.stop="openFolderContextMenu($event, subject)"
              @keydown.enter.prevent="enterSubjectFolder(subject.id)"
              @dragover.prevent="handleSubjectDragOver($event, subject.id)"
              @dragleave="handleSubjectDragLeave(subject.id)"
              @drop.prevent.stop="handleDropOnSubject($event, subject.id)"
            >
              <div class="tile-glyph-wrap">
                <svg class="folder-svg" viewBox="0 0 64 56" fill="none" aria-hidden="true">
                  <path
                    d="M6 12C6 8.68629 8.68629 6 12 6H23.5147C25.106 6 26.6321 6.63214 27.7574 7.75736L31 11H52C55.3137 11 58 13.6863 58 17V44C58 47.3137 55.3137 50 52 50H12C8.68629 50 6 47.3137 6 44V12Z"
                    fill="#DFC48C"
                  />
                  <path
                    d="M6 18C6 15.7909 7.79086 14 10 14H54C56.2091 14 58 15.7909 58 18V44C58 47.3137 55.3137 50 52 50H12C8.68629 50 6 47.3137 6 44V18Z"
                    fill="#E9D3A4"
                  />
                </svg>
              </div>
              <div class="tile-title" :title="subject.name">{{ subject.name }}</div>
              <div class="tile-meta">{{ fileCountBySubject.get(subject.id) || 0 }} 个文件</div>
            </div>

            <!-- Source files in medium-icon cards -->
            <div
              v-for="file in displayedFiles"
              :key="file.id"
              class="explorer-tile file-tile"
              :class="{
                'is-selected': selectedFileIdSet.has(file.id),
                'is-previewing': previewSourceId === file.id,
                'is-dragging': draggingFileIdSet.has(file.id),
              }"
              tabindex="0"
              draggable="true"
              @click.stop="handleFileClick($event, file)"
              @dblclick.stop="openFilePreview(file)"
              @contextmenu.prevent.stop="openFileContextMenu($event, file)"
              @keydown.enter.prevent="openFilePreview(file)"
              @dragstart="handleFileDragStart($event, file)"
              @dragend="handleFileDragEnd"
            >
              <div class="tile-glyph-wrap">
                <svg
                  class="doc-svg"
                  :class="`tone-${resolveIconTone(file)}`"
                  viewBox="0 0 56 64"
                  fill="none"
                  aria-hidden="true"
                >
                  <path
                    d="M10 6C10 3.79086 11.7909 2 14 2H36L48 14V56C48 58.2091 46.2091 60 44 60H14C11.7909 60 10 58.2091 10 56V6Z"
                    class="doc-body"
                  />
                  <path d="M36 2L48 14H40C37.7909 14 36 12.2091 36 10V2Z" class="doc-fold" />
                  <rect x="16" y="25" width="24" height="3" rx="1.5" class="doc-line" />
                  <rect x="16" y="32" width="18" height="3" rx="1.5" class="doc-line" />
                  <rect x="15" y="41" width="26" height="12" rx="4" class="doc-badge" />
                  <text
                    x="28"
                    y="49.5"
                    text-anchor="middle"
                    class="doc-ext-label"
                  >
                    {{ formatExtBadge(file) }}
                  </text>
                </svg>

                <!-- Non-READY status dot/badge only -->
                <span
                  v-if="getIngestionStateKind(file) === 'processing'"
                  class="status-dot is-processing"
                  :title="getIngestionTooltip(file)"
                />
                <span
                  v-else-if="getIngestionStateKind(file) === 'failed'"
                  class="status-dot is-failed"
                  :title="getIngestionTooltip(file)"
                >
                  !
                </span>
              </div>

              <div class="tile-title" :title="file.name">{{ file.name }}</div>
              <div class="tile-meta" :title="formatFileMeta(file)">
                {{ formatFileMeta(file) }}
              </div>
            </div>
          </div>
        </div>

        <!-- External OS Drag-Drop Overlay -->
        <div v-if="isExternalDragOver" class="drop-overlay" aria-hidden="true">
          <div class="drop-overlay-card">
            <IconUpload :size="26" :stroke-width="1.8" />
            <p class="drop-overlay-title">松开即可导入资料</p>
            <p class="drop-overlay-sub">
              {{
                activeNav.kind === 'subject' && currentSubject
                  ? `将按顺序确认导入到「${currentSubject.name}」`
                  : '支持多文件队列逐个确认学科与名称'
              }}
            </p>
          </div>
        </div>
      </main>

      <!-- Right Slide-Over Preview Drawer -->
      <Transition name="drawer-slide">
        <aside
          v-if="previewFile && previewSource"
          class="preview-drawer"
          aria-label="文件预览"
        >
          <FilePreview
            :file="previewFile"
            :bare="false"
            @close="closePreviewDrawer"
          >
            <template #header-actions>
              <button
                type="button"
                class="drawer-workspace-btn"
                @click="openInWorkspace(previewSource)"
              >
                <span>在工作区打开 →</span>
              </button>
              <button
                type="button"
                class="drawer-close-btn"
                aria-label="关闭预览"
                title="关闭预览"
                @click="closePreviewDrawer"
              >
                <IconX :size="15" :stroke-width="2.1" />
              </button>
            </template>
          </FilePreview>
        </aside>
      </Transition>
    </div>

    <!-- Context Menu (Teleport to body) -->
    <Teleport to="body">
      <div
        v-if="contextMenu"
        ref="contextMenuRef"
        class="ctx-menu"
        :style="{ left: `${contextMenu.x}px`, top: `${contextMenu.y}px` }"
        role="menu"
        @click.stop
        @contextmenu.prevent
      >
        <!-- Single file menu -->
        <template v-if="contextMenu.kind === 'file'">
          <button type="button" class="ctx-item" @click="runCtxPreview(contextMenu.file)">
            <IconEye :size="14" />
            <span>打开预览</span>
          </button>
          <button type="button" class="ctx-item" @click="runCtxOpenWorkspace(contextMenu.file)">
            <IconArrowUpRight :size="14" />
            <span>在工作区打开</span>
          </button>
          <button type="button" class="ctx-item" @click="runCtxExport([contextMenu.file])">
            <IconDownload :size="14" />
            <span>导出原文件</span>
          </button>

          <div
            class="ctx-submenu-anchor"
            @mouseenter="showMoveSubmenu = true"
            @mouseleave="showMoveSubmenu = false"
          >
            <button
              type="button"
              class="ctx-item has-submenu"
              @click="showMoveSubmenu = !showMoveSubmenu"
            >
              <IconFolderSymlink :size="14" />
              <span>移动到学科</span>
              <IconChevronRight :size="13" class="ctx-arrow" />
            </button>

            <div
              v-if="showMoveSubmenu"
              class="ctx-submenu"
              :class="{ 'flip-left': submenuFlipLeft }"
            >
              <button
                v-for="subject in getMoveTargets([contextMenu.file])"
                :key="subject.id"
                type="button"
                class="ctx-item"
                @click="runCtxMoveFiles([contextMenu.file.id], subject.id)"
              >
                <span class="ctx-subject-name">{{ subject.name }}</span>
              </button>
              <div v-if="getMoveTargets([contextMenu.file]).length === 0" class="ctx-empty">
                暂无其他学科
              </div>
            </div>
          </div>

          <button type="button" class="ctx-item" @click="runCtxRename(contextMenu.file)">
            <IconEdit :size="14" />
            <span>重命名</span>
          </button>
          <button type="button" class="ctx-item" @click="runCtxReparse(contextMenu.file)">
            <IconRefresh :size="14" />
            <span>重新解析</span>
          </button>
          <div class="ctx-divider" />
          <button type="button" class="ctx-item is-danger" @click="runCtxRequestDelete([contextMenu.file])">
            <IconTrash :size="14" />
            <span>删除</span>
          </button>
        </template>

        <!-- Batch multi-file menu -->
        <template v-else-if="contextMenu.kind === 'batch'">
          <div class="ctx-header">已选中 {{ contextMenu.files.length }} 个文件</div>
          <button type="button" class="ctx-item" @click="runCtxExport(contextMenu.files)">
            <IconDownload :size="14" />
            <span>批量导出</span>
          </button>

          <div
            class="ctx-submenu-anchor"
            @mouseenter="showMoveSubmenu = true"
            @mouseleave="showMoveSubmenu = false"
          >
            <button
              type="button"
              class="ctx-item has-submenu"
              @click="showMoveSubmenu = !showMoveSubmenu"
            >
              <IconFolderSymlink :size="14" />
              <span>批量移动学科</span>
              <IconChevronRight :size="13" class="ctx-arrow" />
            </button>

            <div
              v-if="showMoveSubmenu"
              class="ctx-submenu"
              :class="{ 'flip-left': submenuFlipLeft }"
            >
              <button
                v-for="subject in getMoveTargets(contextMenu.files)"
                :key="subject.id"
                type="button"
                class="ctx-item"
                @click="runCtxMoveFiles(contextMenu.files.map(item => item.id), subject.id)"
              >
                <span class="ctx-subject-name">{{ subject.name }}</span>
              </button>
              <div v-if="getMoveTargets(contextMenu.files).length === 0" class="ctx-empty">
                暂无可移动目标学科
              </div>
            </div>
          </div>

          <div class="ctx-divider" />
          <button type="button" class="ctx-item is-danger" @click="runCtxRequestDelete(contextMenu.files)">
            <IconTrash :size="14" />
            <span>批量删除</span>
          </button>
        </template>

        <!-- Subject folder menu -->
        <template v-else-if="contextMenu.kind === 'folder'">
          <button type="button" class="ctx-item" @click="runCtxEnterFolder(contextMenu.subject.id)">
            <IconFolderOpen :size="14" />
            <span>打开文件夹</span>
          </button>
          <button type="button" class="ctx-item" @click="runCtxEnterSubjectWorkspace(contextMenu.subject.id)">
            <IconArrowUpRight :size="14" />
            <span>进入工作区</span>
          </button>
          <button type="button" class="ctx-item" @click="runCtxImportToSubject(contextMenu.subject.id)">
            <IconPlus :size="14" />
            <span>导入到此学科</span>
          </button>
        </template>
      </div>
    </Teleport>

    <!-- Sequential 1/N Import Dialog -->
    <FileRegisterDialog
      v-model="showRegisterModal"
      :title="registerDialogTitle"
      :submit-text="registerDialogSubmitText"
      :default-subject-id="importDefaultSubjectId"
      :initial-file="activeImportFile"
      :allow-multiple="true"
      :is-uploading="isUploading"
      :upload-progress="uploadProgress"
      :upload-stage="uploadStatusText"
      :accepted-extensions="SUPPORTED_UPLOAD_EXTENSIONS"
      @submit="handleRegisterSubmit"
      @select-multiple="handleDialogSelectMultiple"
      @cancel="handleRegisterCancel"
    />

    <!-- Rename Modal -->
    <ModalShell
      v-model="showRenameModal"
      title="重命名文件"
      size="sm"
      :prevent-close="isRenaming"
    >
      <form id="asset-rename-form" class="dialog-form" @submit.prevent="submitRename">
        <label class="dialog-label" for="asset-rename-input">文件名称</label>
        <input
          id="asset-rename-input"
          ref="renameInputRef"
          v-model="renameDraft"
          type="text"
          class="dialog-input"
          placeholder="请输入新的文件名称"
          :disabled="isRenaming"
          @keydown.enter.prevent="submitRename"
        />
      </form>
      <template #footer>
        <div class="dialog-footer">
          <button
            type="button"
            class="secondary-btn"
            :disabled="isRenaming"
            @click="showRenameModal = false"
          >
            取消
          </button>
          <button
            type="submit"
            form="asset-rename-form"
            class="import-btn"
            :disabled="isRenaming || !renameDraft.trim()"
          >
            {{ isRenaming ? '保存中...' : '保存名称' }}
          </button>
        </div>
      </template>
    </ModalShell>

    <!-- Delete Confirm Modal -->
    <ModalShell
      v-model="showDeleteModal"
      :title="deleteTargets.length > 1 ? '批量删除文件' : '删除文件'"
      size="sm"
      :prevent-close="isDeleting"
    >
      <p class="delete-confirm-copy">
        <template v-if="deleteTargets.length === 1">
          确定将「<strong>{{ deleteTargets[0].name }}</strong>」移出资料库吗？该文件关联的文档索引将同步清理。
        </template>
        <template v-else>
          确定删除选中的 <strong>{{ deleteTargets.length }}</strong> 个文件吗？相关文档索引将一并移除。
        </template>
      </p>
      <template #footer>
        <div class="dialog-footer">
          <button
            type="button"
            class="secondary-btn"
            :disabled="isDeleting"
            @click="showDeleteModal = false"
          >
            取消
          </button>
          <button
            type="button"
            class="danger-btn"
            :disabled="isDeleting"
            @click="confirmDeleteFiles"
          >
            {{ isDeleting ? '删除中...' : '确认删除' }}
          </button>
        </div>
      </template>
    </ModalShell>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import { ElNotification } from 'element-plus'
import {
  IconActivity,
  IconArrowLeft,
  IconArrowUpRight,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconDownload,
  IconEdit,
  IconEye,
  IconFiles,
  IconFolderOpen,
  IconFolderSymlink,
  IconPlus,
  IconRefresh,
  IconSearch,
  IconSortAscending,
  IconSortDescending,
  IconTrash,
  IconUpload,
  IconX,
} from '@tabler/icons-vue'
import FilePreview from '@/components/FilePreview.vue'
import FileRegisterDialog from '@/components/asset/FileRegisterDialog.vue'
import DocumentProcessingCenter from '@/components/documentProcessing/DocumentProcessingCenter.vue'
import ModalShell from '@/components/modal/ModalShell.vue'
import { useAuthStore } from '@/store/useAuthStore'
import { useAssetStore } from '@/store/useAssetStore'
import { useDocumentProcessingStore } from '@/store/useDocumentProcessingStore'
import { useSourceStore } from '@/store/useSourceStore'
import { useSubjectStore } from '@/store/useSubjectStore'
import { sourcePhaseLabel } from '@/utils/documentProcessingStatus'
import { isSafeExternalHttpUrl } from '@/utils/externalLink'
import {
  getFileExtension,
  SUPPORTED_UPLOAD_EXTENSIONS,
  validateUploadFile,
} from '@/utils/filePreview'
import { getSubjectIconComponent } from '@/utils/subjectIcon'

type SourceFileModel = ReturnType<typeof useSourceStore>['sources'][number]
type SubjectModel = ReturnType<typeof useSubjectStore>['subjects'][number]

type NavState =
  | { kind: 'all' }
  | { kind: 'subject'; subjectId: string }
  | { kind: 'queue' }

type SortField = 'updated' | 'name' | 'size'

type ContextMenuState =
  | { kind: 'file'; x: number; y: number; file: SourceFileModel }
  | { kind: 'batch'; x: number; y: number; files: SourceFileModel[] }
  | { kind: 'folder'; x: number; y: number; subject: SubjectModel }

type IconTone = 'pdf' | 'ppt' | 'doc' | 'md' | 'other'

interface RegisterSubmitPayload {
  file: File
  name: string
  subjectId: string
}

const router = useRouter()
const authStore = useAuthStore()
const subjectStore = useSubjectStore()
const sourceStore = useSourceStore()
const assetStore = useAssetStore()
const docStore = useDocumentProcessingStore()

const activeNav = ref<NavState>({ kind: 'all' })
const searchQuery = ref('')
const sortField = ref<SortField>('updated')
const sortAscending = ref(false)

const selectedFileIds = ref<string[]>([])
const selectionAnchorId = ref<string | null>(null)
const selectedFolderId = ref<string | null>(null)
const previewSourceId = ref<string | null>(null)

const draggedFileIds = ref<string[]>([])
const dragOverSubjectId = ref<string | null>(null)
const externalDragDepth = ref(0)
const isExternalDragOver = ref(false)

const sortDropdownRef = ref<HTMLElement | null>(null)
const contextMenuRef = ref<HTMLElement | null>(null)
const renameInputRef = ref<HTMLInputElement | null>(null)

const SORT_OPTIONS: Array<{ field: SortField; label: string }> = [
  { field: 'updated', label: '最近修改' },
  { field: 'name', label: '名称' },
  { field: 'size', label: '文件大小' },
]

const showSortMenu = ref(false)
const contextMenu = ref<ContextMenuState | null>(null)
const showMoveSubmenu = ref(false)
const submenuFlipLeft = ref(false)

// Sequential 1 / N import queue state
const importQueue = ref<File[]>([])
const importIndex = ref(0)
const importDefaultSubjectId = ref('')
const showRegisterModal = ref(false)
const isUploading = ref(false)
const uploadProgress = ref(0)
const uploadStatusText = ref('')

// Rename modal state
const showRenameModal = ref(false)
const renameTargetId = ref<string | null>(null)
const renameDraft = ref('')
const isRenaming = ref(false)

// Delete confirmation state
const showDeleteModal = ref(false)
const deleteTargets = ref<SourceFileModel[]>([])
const isDeleting = ref(false)

const isComponentMounted = ref(true)
const activeExportObjectUrls = new Set<string>()
const exportRevokeTimers = new Set<number>()

const orderedSubjects = computed(() => {
  return [...subjectStore.subjects].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
})

const subjectMap = computed(() => {
  const map = new Map<string, SubjectModel>()
  for (const subject of subjectStore.subjects) {
    map.set(subject.id, subject)
  }
  return map
})

const activeSources = computed(() => {
  return sourceStore.sources.filter(item => !item.deletedAt)
})

const sourceById = computed(() => {
  const map = new Map<string, SourceFileModel>()
  for (const item of activeSources.value) {
    map.set(item.id, item)
  }
  return map
})

const totalFileCount = computed(() => activeSources.value.length)

const fileCountBySubject = computed(() => {
  const counts = new Map<string, number>()
  for (const source of activeSources.value) {
    counts.set(source.subjectId, (counts.get(source.subjectId) || 0) + 1)
  }
  return counts
})

const subjectSortStats = computed(() => {
  const stats = new Map<string, { fileCount: number; totalSizeBytes: number; latestUpdatedMs: number }>()
  for (const source of activeSources.value) {
    const prev = stats.get(source.subjectId) || { fileCount: 0, totalSizeBytes: 0, latestUpdatedMs: 0 }
    const updatedMs = Date.parse(source.updatedAt || source.createdAt || '') || 0
    stats.set(source.subjectId, {
      fileCount: prev.fileCount + 1,
      totalSizeBytes: prev.totalSizeBytes + (source.fileSize ?? 0),
      latestUpdatedMs: Math.max(prev.latestUpdatedMs, updatedMs),
    })
  }
  return stats
})

const activeSortLabel = computed(() => {
  return SORT_OPTIONS.find(option => option.field === sortField.value)?.label || '最近修改'
})

const pausedDraftIdSet = computed(() => new Set(docStore.pausedDraftSourceIds))

const sourceRevisionMap = computed(() => {
  const map = new Map<string, string | undefined>()
  for (const source of activeSources.value) {
    map.set(source.id, source.ingestionRevision)
  }
  return map
})

const relevantProcessingJobs = computed(() => {
  return docStore.jobs.filter((job) => {
    if (job.phase === 'READY' || pausedDraftIdSet.value.has(job.sourceId)) return false
    const revision = sourceRevisionMap.value.get(job.sourceId)
    return !revision || !job.ingestionRevision || job.ingestionRevision === revision
  })
})

const failedJobSourceIdSet = computed(() => {
  const ids = new Set<string>()
  for (const job of relevantProcessingJobs.value) {
    if (job.phase === 'FAILED_LOCAL' || job.phase === 'FAILED_SERVER') {
      ids.add(job.sourceId)
    }
  }
  return ids
})

const activeJobSourceIdSet = computed(() => {
  const ids = new Set<string>()
  for (const job of relevantProcessingJobs.value) {
    if (job.phase !== 'FAILED_LOCAL' && job.phase !== 'FAILED_SERVER') {
      ids.add(job.sourceId)
    }
  }
  return ids
})

const queueStats = computed(() => {
  let active = 0
  let failed = 0
  for (const source of activeSources.value) {
    const state = getIngestionStateKind(source)
    if (state === 'failed') failed += 1
    else if (state === 'processing') active += 1
  }
  return {
    active,
    failed,
    total: active + failed,
  }
})

const currentSubject = computed(() => {
  if (activeNav.value.kind !== 'subject') return null
  return subjectMap.value.get(activeNav.value.subjectId) || null
})

const visibleSubjectFolders = computed(() => {
  if (activeNav.value.kind !== 'all') return []
  const keyword = searchQuery.value.trim().toLowerCase()
  const filtered = keyword
    ? orderedSubjects.value.filter(subject => subject.name.toLowerCase().includes(keyword))
    : [...orderedSubjects.value]
  return filtered.sort((a, b) => compareSubjects(a, b, sortField.value, sortAscending.value))
})

const displayedFiles = computed(() => {
  const keyword = searchQuery.value.trim().toLowerCase()
  const nav = activeNav.value
  if (nav.kind === 'queue') return []
  if (nav.kind === 'all' && !keyword) return []

  const scoped = activeSources.value.filter((source) => {
    if (nav.kind === 'subject' && source.subjectId !== nav.subjectId) return false
    if (!keyword) return true
    const subjectName = subjectMap.value.get(source.subjectId)?.name?.toLowerCase() || ''
    return (
      source.name.toLowerCase().includes(keyword) ||
      source.fileType.toLowerCase().includes(keyword) ||
      subjectName.includes(keyword)
    )
  })

  return [...scoped].sort((a, b) => compareFiles(a, b, sortField.value, sortAscending.value))
})

const selectedFileIdSet = computed(() => new Set(selectedFileIds.value))
const draggingFileIdSet = computed(() => new Set(draggedFileIds.value))

const previewSource = computed(() => {
  if (!previewSourceId.value) return null
  return sourceById.value.get(previewSourceId.value) || null
})

const previewFile = computed(() => {
  const source = previewSource.value
  if (!source) return null
  return {
    id: source.id,
    name: source.name,
    fileType: source.fileType,
    assetId: source.assetId,
    subjectId: source.subjectId,
    ingestionStatus: source.ingestionStatus,
    version: source.version,
    updatedAt: source.updatedAt,
    fileSize: source.fileSize,
  }
})

const activeImportFile = computed(() => importQueue.value[importIndex.value] ?? null)

const registerDialogTitle = computed(() => {
  if (importQueue.value.length > 1) {
    return `导入文件 (${importIndex.value + 1} / ${importQueue.value.length})`
  }
  return '导入文件'
})

const registerDialogSubmitText = computed(() => {
  if (importQueue.value.length > 1 && importIndex.value + 1 < importQueue.value.length) {
    return '确认并继续下一个'
  }
  return '确认导入'
})

const emptyStateTitle = computed(() => {
  if (searchQuery.value.trim()) return '没有找到匹配的文件或学科'
  if (activeNav.value.kind === 'subject') return '该学科下还没有文件'
  return '资料库还是空的'
})

const emptyStateHint = computed(() => {
  if (searchQuery.value.trim()) return '试试更换关键词，或清空搜索查看全部内容'
  return '点击右上角「导入」按钮，或直接将桌面文件拖入此区域'
})

watch(activeSources, (rows) => {
  const validIds = new Set(rows.map(item => item.id))
  selectedFileIds.value = selectedFileIds.value.filter(id => validIds.has(id))
  if (previewSourceId.value && !validIds.has(previewSourceId.value)) {
    previewSourceId.value = null
  }
  if (selectionAnchorId.value && !validIds.has(selectionAnchorId.value)) {
    selectionAnchorId.value = null
  }
})

watch(
  () => activeNav.value,
  () => {
    closeContextMenu()
    showSortMenu.value = false
    selectedFileIds.value = []
    selectedFolderId.value = null
    selectionAnchorId.value = null
  },
  { deep: true },
)

onMounted(async () => {
  window.addEventListener('keydown', handleWindowKeydown)
  window.addEventListener('mousedown', handleWindowPointerDown)
  window.addEventListener('resize', closeContextMenu)
  window.addEventListener('scroll', handleWindowScroll, true)

  const mountGeneration = authStore.loginGeneration
  await Promise.all([
    subjectStore.loadSubjects(),
    sourceStore.loadSources(),
    docStore.refresh(),
  ])
  if (!isComponentMounted.value || authStore.loginGeneration !== mountGeneration) return
})

onUnmounted(() => {
  isComponentMounted.value = false
  window.removeEventListener('keydown', handleWindowKeydown)
  window.removeEventListener('mousedown', handleWindowPointerDown)
  window.removeEventListener('resize', closeContextMenu)
  window.removeEventListener('scroll', handleWindowScroll, true)
  for (const timer of exportRevokeTimers) {
    window.clearTimeout(timer)
  }
  exportRevokeTimers.clear()
  for (const url of activeExportObjectUrls) {
    URL.revokeObjectURL(url)
  }
  activeExportObjectUrls.clear()
})

function navigateToAll() {
  activeNav.value = { kind: 'all' }
}

function enterSubjectFolder(subjectId: string) {
  selectedFolderId.value = null
  activeNav.value = { kind: 'subject', subjectId }
}

function openQueueView() {
  closePreviewDrawer()
  activeNav.value = { kind: 'queue' }
}

function selectFolderTile(subjectId: string) {
  closeContextMenu()
  selectedFileIds.value = []
  selectionAnchorId.value = null
  selectedFolderId.value = subjectId
}

function clearSelection() {
  selectedFileIds.value = []
  selectionAnchorId.value = null
  selectedFolderId.value = null
}

function handleStageBackgroundClick() {
  closeContextMenu()
  clearSelection()
}

function handleFileClick(event: MouseEvent, file: SourceFileModel) {
  closeContextMenu()
  selectedFolderId.value = null

  if (event.shiftKey && selectionAnchorId.value) {
    const visibleIds = displayedFiles.value.map(item => item.id)
    const startIdx = visibleIds.indexOf(selectionAnchorId.value)
    const endIdx = visibleIds.indexOf(file.id)
    if (startIdx >= 0 && endIdx >= 0) {
      const [from, to] = startIdx <= endIdx ? [startIdx, endIdx] : [endIdx, startIdx]
      const range = visibleIds.slice(from, to + 1)
      if (event.ctrlKey || event.metaKey) {
        const merged = new Set([...selectedFileIds.value, ...range])
        selectedFileIds.value = Array.from(merged)
      } else {
        selectedFileIds.value = range
      }
      return
    }
  }

  if (event.ctrlKey || event.metaKey) {
    if (selectedFileIdSet.value.has(file.id)) {
      selectedFileIds.value = selectedFileIds.value.filter(id => id !== file.id)
    } else {
      selectedFileIds.value = [...selectedFileIds.value, file.id]
    }
    selectionAnchorId.value = file.id
    return
  }

  selectedFileIds.value = [file.id]
  selectionAnchorId.value = file.id
}

function openFilePreview(file: SourceFileModel) {
  closeContextMenu()
  selectedFolderId.value = null
  selectedFileIds.value = [file.id]
  selectionAnchorId.value = file.id
  previewSourceId.value = file.id
}

function closePreviewDrawer() {
  previewSourceId.value = null
}

function openInWorkspace(file: SourceFileModel) {
  closeContextMenu()
  void router.push({
    path: `/subject/${file.subjectId}`,
    query: { sourceId: file.id },
  })
}

// Internal HTML5 drag-to-move
function handleFileDragStart(event: DragEvent, file: SourceFileModel) {
  closeContextMenu()
  const targets = selectedFileIdSet.value.has(file.id)
    ? [...selectedFileIds.value]
    : [file.id]
  if (!selectedFileIdSet.value.has(file.id)) {
    selectedFileIds.value = [file.id]
    selectionAnchorId.value = file.id
  }
  draggedFileIds.value = targets
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('application/x-auralis-source-ids', JSON.stringify(targets))
  }
}

function handleFileDragEnd() {
  draggedFileIds.value = []
  dragOverSubjectId.value = null
}

function handleSubjectDragOver(event: DragEvent, subjectId: string) {
  if (!draggedFileIds.value.length) return
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
  dragOverSubjectId.value = subjectId
}

function handleSubjectDragLeave(subjectId: string) {
  if (dragOverSubjectId.value === subjectId) {
    dragOverSubjectId.value = null
  }
}

async function handleDropOnSubject(event: DragEvent, targetSubjectId: string) {
  dragOverSubjectId.value = null
  const droppedExternalFiles = event.dataTransfer?.files ? Array.from(event.dataTransfer.files) : []
  if (draggedFileIds.value.length === 0 && droppedExternalFiles.length > 0) {
    externalDragDepth.value = 0
    isExternalDragOver.value = false
    await enqueueImportFiles(droppedExternalFiles, targetSubjectId)
    return
  }

  const idsToMove = [...draggedFileIds.value]
  draggedFileIds.value = []
  if (!idsToMove.length) return
  await moveFilesToSubject(idsToMove, targetSubjectId)
}

// External OS file drop onto Asset stage
function isExternalFileTransfer(event: DragEvent): boolean {
  if (draggedFileIds.value.length > 0) return false
  const types = event.dataTransfer?.types
  if (!types) return false
  return Array.from(types).includes('Files')
}

function handleStageDragEnter(event: DragEvent) {
  if (!isExternalFileTransfer(event)) return
  externalDragDepth.value += 1
  isExternalDragOver.value = true
}

function handleStageDragOver(event: DragEvent) {
  if (!isExternalFileTransfer(event)) return
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
  isExternalDragOver.value = true
}

function handleStageDragLeave(event: DragEvent) {
  if (!isExternalDragOver.value) return
  externalDragDepth.value = Math.max(0, externalDragDepth.value - 1)
  const currentTarget = event.currentTarget as HTMLElement | null
  const related = event.relatedTarget as Node | null
  if (externalDragDepth.value === 0 || (currentTarget && (!related || !currentTarget.contains(related)))) {
    externalDragDepth.value = 0
    isExternalDragOver.value = false
  }
}

async function handleStageDrop(event: DragEvent) {
  externalDragDepth.value = 0
  isExternalDragOver.value = false
  if (draggedFileIds.value.length > 0) return
  const files = event.dataTransfer?.files ? Array.from(event.dataTransfer.files) : []
  if (!files.length) return
  await enqueueImportFiles(files)
}

// Import flow (direct modal + 1 / N sequential queue)
function openImportDialog(preferredSubjectId?: string) {
  closeContextMenu()
  showSortMenu.value = false
  importQueue.value = []
  importIndex.value = 0
  uploadProgress.value = 0
  uploadStatusText.value = ''
  importDefaultSubjectId.value =
    preferredSubjectId ??
    (activeNav.value.kind === 'subject' ? activeNav.value.subjectId : '')
  showRegisterModal.value = true
}

async function handleDialogSelectMultiple(payload: { files: File[]; subjectId: string }) {
  await enqueueImportFiles(payload.files, payload.subjectId || undefined)
}

function selectSortField(field: SortField) {
  sortField.value = field
  showSortMenu.value = false
}

async function enqueueImportFiles(rawFiles: File[], preferredSubjectId?: string) {
  const validFiles: File[] = []
  const rejectedReasons: string[] = []

  for (const file of rawFiles) {
    try {
      validateUploadFile(file)
      validFiles.push(file)
    } catch (error) {
      rejectedReasons.push(`${file.name}: ${extractErrorMessage(error, '不支持该文件格式')}`)
    }
  }

  if (rejectedReasons.length > 0) {
    ElNotification({
      title: validFiles.length > 0 ? '部分文件已跳过' : '文件无法导入',
      message: rejectedReasons[0],
      type: 'warning',
    })
  }

  if (validFiles.length === 0) return

  importDefaultSubjectId.value =
    preferredSubjectId ??
    (activeNav.value.kind === 'subject' ? activeNav.value.subjectId : '')
  importQueue.value = validFiles
  importIndex.value = 0
  uploadProgress.value = 0
  uploadStatusText.value = ''

  showRegisterModal.value = false
  await nextTick()
  if (!isComponentMounted.value) return
  showRegisterModal.value = true
}

async function handleRegisterSubmit(payload: RegisterSubmitPayload) {
  if (!payload.file || !payload.subjectId || !payload.name.trim() || isUploading.value) return

  const submitGeneration = authStore.loginGeneration
  isUploading.value = true
  uploadProgress.value = 0
  uploadStatusText.value = '正在准备文件...'

  try {
    validateUploadFile(payload.file)
    const asset = await assetStore.upload(payload.file, (percent, stage) => {
      uploadProgress.value = percent
      if (stage) uploadStatusText.value = stage
    })

    if (!isComponentMounted.value || authStore.loginGeneration !== submitGeneration) return

    uploadStatusText.value = '正在保存资料记录...'
    const createdTitle = payload.name.trim()
    const createdId = await sourceStore.createFileSource(
      payload.subjectId,
      createdTitle,
      asset.id,
      '[]',
      asset.sizeBytes,
    )

    if (!isComponentMounted.value || authStore.loginGeneration !== submitGeneration) return

    const hasNext = importIndex.value + 1 < importQueue.value.length
    showRegisterModal.value = false
    uploadProgress.value = 0
    uploadStatusText.value = ''
    selectedFileIds.value = [createdId]
    selectionAnchorId.value = createdId

    void docStore.refresh()

    if (hasNext) {
      importDefaultSubjectId.value = payload.subjectId
      await nextTick()
      if (!isComponentMounted.value || authStore.loginGeneration !== submitGeneration) return
      importIndex.value += 1
      showRegisterModal.value = true
      return
    }

    importQueue.value = []
    importIndex.value = 0
    ElNotification({
      title: '导入完成',
      message: `${createdTitle} 已加入资料库并排队解析`,
      type: 'success',
    })
  } catch (err: any) {
    uploadProgress.value = 0
    uploadStatusText.value = ''
    ElNotification({
      title: '导入失败',
      message: extractErrorMessage(err, '文件导入失败，请稍后重试'),
      type: 'error',
    })
  } finally {
    isUploading.value = false
  }
}

function handleRegisterCancel() {
  showRegisterModal.value = false
  importQueue.value = []
  importIndex.value = 0
  uploadProgress.value = 0
  uploadStatusText.value = ''
}

// Context menus
async function openFileContextMenu(event: MouseEvent, file: SourceFileModel) {
  if (!selectedFileIdSet.value.has(file.id)) {
    selectedFileIds.value = [file.id]
    selectionAnchorId.value = file.id
  }
  selectedFolderId.value = null
  showMoveSubmenu.value = false

  const selectedFiles = displayedFiles.value.filter(item => selectedFileIdSet.value.has(item.id))
  contextMenu.value = selectedFiles.length > 1
    ? { kind: 'batch', x: event.clientX, y: event.clientY, files: selectedFiles }
    : { kind: 'file', x: event.clientX, y: event.clientY, file }

  await clampContextMenuPosition(event.clientX, event.clientY)
}

async function openFolderContextMenu(event: MouseEvent, subject: SubjectModel) {
  selectedFolderId.value = subject.id
  selectedFileIds.value = []
  showMoveSubmenu.value = false
  contextMenu.value = { kind: 'folder', x: event.clientX, y: event.clientY, subject }
  await clampContextMenuPosition(event.clientX, event.clientY)
}

async function clampContextMenuPosition(rawX: number, rawY: number) {
  await nextTick()
  const el = contextMenuRef.value
  if (!el || !contextMenu.value) return
  const rect = el.getBoundingClientRect()
  const margin = 10
  const maxX = Math.max(margin, window.innerWidth - rect.width - margin)
  const maxY = Math.max(margin, window.innerHeight - rect.height - margin)
  const clampedX = Math.min(rawX, maxX)
  const clampedY = Math.min(rawY, maxY)
  contextMenu.value = {
    ...contextMenu.value,
    x: clampedX,
    y: clampedY,
  }
  submenuFlipLeft.value = clampedX + rect.width + 188 > window.innerWidth
}

function handleWindowScroll(event: Event) {
  if (!contextMenu.value) return
  const target = event.target as Node | null
  if (contextMenuRef.value && target && contextMenuRef.value.contains(target)) return
  closeContextMenu()
}

function closeContextMenu() {
  contextMenu.value = null
  showMoveSubmenu.value = false
}

function getMoveTargets(files: SourceFileModel[]): SubjectModel[] {
  const uniqueSubjectIds = new Set(files.map(file => file.subjectId))
  if (uniqueSubjectIds.size === 1) {
    const currentId = files[0].subjectId
    return orderedSubjects.value.filter(subject => subject.id !== currentId)
  }
  return orderedSubjects.value
}

function runCtxPreview(file: SourceFileModel) {
  openFilePreview(file)
}

function runCtxOpenWorkspace(file: SourceFileModel) {
  openInWorkspace(file)
}

function runCtxEnterFolder(subjectId: string) {
  closeContextMenu()
  enterSubjectFolder(subjectId)
}

function runCtxEnterSubjectWorkspace(subjectId: string) {
  closeContextMenu()
  void router.push(`/subject/${subjectId}`)
}

function runCtxImportToSubject(subjectId: string) {
  openImportDialog(subjectId)
}

function triggerBlobDownload(blob: Blob, filename: string) {
  const downloadUrl = URL.createObjectURL(blob)
  activeExportObjectUrls.add(downloadUrl)
  const anchor = document.createElement('a')
  anchor.href = downloadUrl
  anchor.download = filename
  anchor.rel = 'noopener'
  document.body.appendChild(anchor)
  anchor.click()
  anchor.remove()
  const timer = window.setTimeout(() => {
    exportRevokeTimers.delete(timer)
    if (activeExportObjectUrls.delete(downloadUrl)) {
      URL.revokeObjectURL(downloadUrl)
    }
  }, 1000)
  exportRevokeTimers.add(timer)
}

async function runCtxExport(files: SourceFileModel[]) {
  closeContextMenu()
  const exportGeneration = authStore.loginGeneration
  const isExportScopeStale = () => !isComponentMounted.value || authStore.loginGeneration !== exportGeneration
  let exported = 0
  const failedNames: string[] = []

  for (const source of files) {
    if (isExportScopeStale()) return
    if (!source.assetId) {
      failedNames.push(source.name)
      continue
    }

    try {
      const resolved = await assetStore.resolveLocalFile(source.assetId, {
        allowCloudFallbackOnCorruption: true,
      })
      if (isExportScopeStale()) {
        resolved?.cleanup()
        return
      }
      if (resolved) {
        try {
          triggerBlobDownload(resolved.file, buildDownloadFilename(source, resolved.file.name))
          exported += 1
        } finally {
          resolved.cleanup()
        }
        continue
      }

      const download = await assetStore.downloadAssetInfo(source.assetId)
      if (isExportScopeStale()) return
      const safeUrl = isSafeExternalHttpUrl(download.url)
      if (!safeUrl) {
        failedNames.push(source.name)
        continue
      }

      const response = await fetch(safeUrl)
      if (isExportScopeStale()) return
      if (!response.ok) throw new Error(`HTTP ${response.status}`)

      const blob = await response.blob()
      if (isExportScopeStale()) return
      triggerBlobDownload(blob, buildDownloadFilename(source, download.originalName))
      exported += 1
    } catch {
      if (isExportScopeStale()) return
      failedNames.push(source.name)
    }
  }

  if (isExportScopeStale()) return

  if (failedNames.length > 0) {
    ElNotification({
      title: exported > 0 ? '部分文件导出失败' : '导出失败',
      message: `未找到「${failedNames[0]}」的本地或云端原文件`,
      type: 'warning',
    })
  } else if (exported > 1) {
    ElNotification({
      title: '批量导出已开始',
      message: `已触发 ${exported} 个原文件保存`,
      type: 'success',
    })
  }
}

async function runCtxMoveFiles(fileIds: string[], targetSubjectId: string) {
  closeContextMenu()
  await moveFilesToSubject(fileIds, targetSubjectId)
}

async function moveFilesToSubject(fileIds: string[], targetSubjectId: string) {
  const targetSubject = subjectMap.value.get(targetSubjectId)
  if (!targetSubject) return

  const candidates = fileIds
    .map(id => sourceById.value.get(id))
    .filter((item): item is SourceFileModel => Boolean(item && item.subjectId !== targetSubjectId))

  if (candidates.length === 0) return

  const opGeneration = authStore.loginGeneration
  let movedCount = 0
  try {
    for (const file of candidates) {
      if (authStore.loginGeneration !== opGeneration) return
      await sourceStore.updateSourceFile(file.id, { subjectId: targetSubjectId })
      movedCount += 1
    }
    if (!isComponentMounted.value || authStore.loginGeneration !== opGeneration) return
    ElNotification({
      title: '已移动学科',
      message: `已将 ${movedCount} 个文件移至「${targetSubject.name}」`,
      type: 'success',
    })
  } catch (error) {
    ElNotification({
      title: '移动失败',
      message: extractErrorMessage(error, '更新文件所属学科失败，请稍后重试'),
      type: 'error',
    })
  }
}

async function runCtxRename(file: SourceFileModel) {
  closeContextMenu()
  renameTargetId.value = file.id
  renameDraft.value = file.name
  showRenameModal.value = true
  await nextTick()
  renameInputRef.value?.focus()
  renameInputRef.value?.select()
}

async function submitRename() {
  const targetId = renameTargetId.value
  const nextTitle = renameDraft.value.trim()
  if (!targetId || !nextTitle || isRenaming.value) return

  const current = sourceById.value.get(targetId)
  if (!current) {
    showRenameModal.value = false
    return
  }
  if (current.name === nextTitle) {
    showRenameModal.value = false
    return
  }

  const renameGeneration = authStore.loginGeneration
  isRenaming.value = true
  try {
    await sourceStore.updateSourceFile(targetId, { title: nextTitle })
    if (!isComponentMounted.value || authStore.loginGeneration !== renameGeneration) return
    showRenameModal.value = false
    renameTargetId.value = null
  } catch (error) {
    ElNotification({
      title: '重命名失败',
      message: extractErrorMessage(error, '无法保存文件名称，请稍后重试'),
      type: 'error',
    })
  } finally {
    isRenaming.value = false
  }
}

async function runCtxReparse(file: SourceFileModel) {
  closeContextMenu()
  const reparseGeneration = authStore.loginGeneration
  try {
    if (pausedDraftIdSet.value.has(file.id)) {
      await sourceStore.resumeDocumentProcessing(file.id)
    } else {
      await sourceStore.retrySourceProcessing(file.id)
    }
    if (!isComponentMounted.value || authStore.loginGeneration !== reparseGeneration) return
    void docStore.refresh()
    ElNotification({
      title: '已重新加入解析',
      message: `${file.name} 正在等待解析处理`,
      type: 'success',
    })
  } catch (error) {
    ElNotification({
      title: '重新解析失败',
      message: extractErrorMessage(error, '无法触发重新解析，请稍后重试'),
      type: 'error',
    })
  }
}

function runCtxRequestDelete(files: SourceFileModel[]) {
  closeContextMenu()
  if (!files.length) return
  deleteTargets.value = [...files]
  showDeleteModal.value = true
}

async function confirmDeleteFiles() {
  if (!deleteTargets.value.length || isDeleting.value) return
  const deleteGeneration = authStore.loginGeneration
  const targets = [...deleteTargets.value]
  isDeleting.value = true
  try {
    for (const file of targets) {
      if (authStore.loginGeneration !== deleteGeneration) return
      await sourceStore.deleteSourceFile(file.id)
    }
    if (!isComponentMounted.value || authStore.loginGeneration !== deleteGeneration) return
    showDeleteModal.value = false
    deleteTargets.value = []
    void docStore.refresh()
    ElNotification({
      title: targets.length > 1 ? '批量删除成功' : '文件已删除',
      message: targets.length > 1 ? `已移除 ${targets.length} 个文件` : `已删除 ${targets[0].name}`,
      type: 'success',
    })
  } catch (error) {
    ElNotification({
      title: '删除失败',
      message: extractErrorMessage(error, '删除文件时出错，请稍后重试'),
      type: 'error',
    })
  } finally {
    isDeleting.value = false
  }
}

// Global keyboard & pointer handlers
function handleWindowPointerDown(event: MouseEvent) {
  const target = event.target as Node | null
  if (showSortMenu.value && !(sortDropdownRef.value && target && sortDropdownRef.value.contains(target))) {
    showSortMenu.value = false
  }
  if (!contextMenu.value) return
  if (contextMenuRef.value && target && contextMenuRef.value.contains(target)) return
  closeContextMenu()
}

function handleWindowKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    if (showSortMenu.value) {
      showSortMenu.value = false
      return
    }
    if (contextMenu.value) {
      closeContextMenu()
      return
    }
    if (showRenameModal.value && !isRenaming.value) {
      showRenameModal.value = false
      return
    }
    if (showDeleteModal.value && !isDeleting.value) {
      showDeleteModal.value = false
      return
    }
    if (previewSourceId.value) {
      closePreviewDrawer()
      return
    }
    clearSelection()
    return
  }

  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
    if (activeNav.value.kind === 'queue') return
    if (showRegisterModal.value || showRenameModal.value || showDeleteModal.value) return
    const activeEl = document.activeElement
    if (
      activeEl instanceof HTMLInputElement ||
      activeEl instanceof HTMLTextAreaElement ||
      activeEl instanceof HTMLSelectElement ||
      (activeEl instanceof HTMLElement && activeEl.isContentEditable)
    ) {
      return
    }
    event.preventDefault()
    selectedFolderId.value = null
    selectedFileIds.value = displayedFiles.value.map(item => item.id)
    selectionAnchorId.value = displayedFiles.value[0]?.id ?? null
  }
}

// Formatting & classification helpers
function getIngestionStateKind(file: SourceFileModel): 'processing' | 'failed' | null {
  if (file.ingestionStatus === 'FAILED' || failedJobSourceIdSet.value.has(file.id)) return 'failed'
  if (
    pausedDraftIdSet.value.has(file.id) ||
    activeJobSourceIdSet.value.has(file.id) ||
    Boolean(docStore.localOcrProgressBySource[file.id])
  ) {
    return 'processing'
  }
  if (file.type === 'FILE' && Boolean(file.ingestionStatus) && file.ingestionStatus !== 'READY') {
    return 'processing'
  }
  return null
}

function getIngestionTooltip(file: SourceFileModel): string {
  const status = file.ingestionStatus
  if (status === 'FAILED' || failedJobSourceIdSet.value.has(file.id)) return '文档解析失败，右键可重试'
  if (pausedDraftIdSet.value.has(file.id)) return '解析暂停中，可在队列或右键继续'
  return sourcePhaseLabel(status)
}

function resolveIconTone(file: SourceFileModel): IconTone {
  const ext = resolveSourceExtension(file)
  if (ext === 'pdf') return 'pdf'
  if (ext === 'ppt' || ext === 'pptx') return 'ppt'
  if (ext === 'doc' || ext === 'docx') return 'doc'
  if (ext === 'md' || ext === 'txt' || ext === 'csv' || ext === 'json' || ext === 'xml') return 'md'
  return 'other'
}

function formatExtBadge(file: SourceFileModel): string {
  const ext = resolveSourceExtension(file)
  if (!ext) return 'FILE'
  if (ext === 'docx') return 'DOCX'
  if (ext === 'pptx') return 'PPTX'
  return ext.slice(0, 4).toUpperCase()
}

function resolveSourceExtension(file: SourceFileModel): string {
  const fromName = getFileExtension(file.name)
  if (fromName) return fromName
  return file.fileType.trim().toLowerCase()
}

function compareSubjects(a: SubjectModel, b: SubjectModel, field: SortField, ascending: boolean): number {
  if (field === 'name') {
    const cmp = a.name.localeCompare(b.name, 'zh-CN')
    return ascending ? cmp : -cmp
  }
  const statsA = subjectSortStats.value.get(a.id)
  const statsB = subjectSortStats.value.get(b.id)
  if (field === 'size') {
    const sizeDiff = (statsA?.totalSizeBytes ?? 0) - (statsB?.totalSizeBytes ?? 0)
    if (sizeDiff !== 0) return ascending ? sizeDiff : -sizeDiff
  } else {
    const updatedDiff = (statsA?.latestUpdatedMs ?? 0) - (statsB?.latestUpdatedMs ?? 0)
    if (updatedDiff !== 0) return ascending ? updatedDiff : -updatedDiff
  }
  const countDiff = (statsA?.fileCount ?? 0) - (statsB?.fileCount ?? 0)
  if (countDiff !== 0) return ascending ? countDiff : -countDiff
  return a.name.localeCompare(b.name, 'zh-CN')
}

function compareFiles(a: SourceFileModel, b: SourceFileModel, field: SortField, ascending: boolean): number {
  let result = 0
  if (field === 'name') {
    result = a.name.localeCompare(b.name, 'zh-CN')
  } else if (field === 'size') {
    result = (a.fileSize ?? 0) - (b.fileSize ?? 0)
  } else {
    const timeA = Date.parse(a.updatedAt || a.createdAt || '') || 0
    const timeB = Date.parse(b.updatedAt || b.createdAt || '') || 0
    result = timeA - timeB
  }
  return ascending ? result : -result
}

function formatFileMeta(file: SourceFileModel): string {
  const sizeOrDate = file.fileSize ? formatByteSize(file.fileSize) : formatShortDate(file.updatedAt)
  if (activeNav.value.kind === 'all') {
    const subjectName = subjectMap.value.get(file.subjectId)?.name
    if (subjectName) return `${subjectName} · ${sizeOrDate}`
  }
  return `${formatExtBadge(file)} · ${sizeOrDate}`
}

function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${kb.toFixed(0)} KB`
  return `${(kb / 1024).toFixed(1)} MB`
}

function formatShortDate(iso: string | undefined): string {
  if (!iso) return '刚刚'
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '刚刚'
  return `${date.getMonth() + 1}/${date.getDate()}`
}

function buildDownloadFilename(source: SourceFileModel, resolvedFilename: string): string {
  const trimmedName = source.name.trim() || resolvedFilename || 'document'
  if (getFileExtension(trimmedName)) return trimmedName
  const fallbackExt = getFileExtension(resolvedFilename) || source.fileType.trim().toLowerCase()
  return fallbackExt ? `${trimmedName}.${fallbackExt}` : trimmedName
}

function extractErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim()) return error.message
  return fallback
}
</script>

<style scoped>
.asset-shell {
  --asset-bg: #F7F6F3;
  --asset-surface: #FFFFFF;
  --asset-surface-muted: #F1EFE9;
  --asset-hover: #ECEAE4;
  --asset-border: rgba(17, 17, 15, 0.08);
  --asset-text: #1A1A18;
  --asset-text-muted: #686862;
  --asset-accent: #6B7B5C;
  --asset-accent-soft: rgba(107, 123, 92, 0.13);
  --asset-accent-ring: rgba(107, 123, 92, 0.38);

  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: var(--asset-bg);
  color: var(--asset-text);
  position: relative;
  user-select: none;
}

html.dark .asset-shell {
  --asset-bg: #181816;
  --asset-surface: #22211F;
  --asset-surface-muted: #282724;
  --asset-hover: #2C2B28;
  --asset-border: rgba(255, 255, 255, 0.09);
  --asset-text: #E5E5E0;
  --asset-text-muted: #9B9A93;
  --asset-accent: #8DA17B;
  --asset-accent-soft: rgba(141, 161, 123, 0.16);
  --asset-accent-ring: rgba(141, 161, 123, 0.42);
}

/* Top bar */
.asset-topbar {
  height: 52px;
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 0 20px;
  background: var(--asset-surface);
  border-bottom: 1px solid var(--asset-border);
}

.topbar-left {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.topbar-back-btn {
  width: 30px;
  height: 30px;
  border-radius: 8px;
  border: 1px solid var(--asset-border);
  background: transparent;
  color: var(--asset-text);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background-color 0.15s ease, opacity 0.15s ease;
}

.topbar-back-btn:hover:not(:disabled) {
  background: var(--asset-hover);
}

.topbar-back-btn:disabled {
  opacity: 0.35;
  cursor: default;
}

.breadcrumbs {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
  font-size: 13.5px;
}

.crumb-btn {
  border: none;
  background: transparent;
  padding: 4px 8px;
  border-radius: 6px;
  color: var(--asset-text-muted);
  font-size: 13.5px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.crumb-btn:hover {
  background: var(--asset-hover);
  color: var(--asset-text);
}

.crumb-btn.is-current {
  color: var(--asset-text);
  font-weight: 600;
}

.crumb-sep {
  color: var(--asset-text-muted);
  opacity: 0.6;
}

.crumb-current {
  color: var(--asset-text);
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.topbar-actions {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-shrink: 0;
}

.search-box {
  position: relative;
  display: flex;
  align-items: center;
  width: 220px;
  height: 32px;
  padding: 0 26px 0 30px;
  border-radius: 8px;
  background: var(--asset-surface-muted);
  border: 1px solid transparent;
  transition: border-color 0.16s ease, background-color 0.16s ease;
}

.search-box:focus-within {
  background: var(--asset-surface);
  border-color: var(--asset-accent-ring);
}

.search-icon {
  position: absolute;
  left: 10px;
  color: var(--asset-text-muted);
  pointer-events: none;
}

.search-input {
  width: 100%;
  border: none;
  background: transparent;
  color: var(--asset-text);
  font-size: 12.5px;
  outline: none;
}

.search-input::placeholder {
  color: var(--asset-text-muted);
}

.search-clear {
  position: absolute;
  right: 6px;
  width: 18px;
  height: 18px;
  border-radius: 999px;
  border: none;
  background: transparent;
  color: var(--asset-text-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.search-clear:hover {
  background: var(--asset-hover);
  color: var(--asset-text);
}

.sort-group {
  position: relative;
  display: inline-flex;
  align-items: center;
  height: 32px;
  border-radius: 8px;
  background: var(--asset-surface-muted);
  border: 1px solid var(--asset-border);
  overflow: visible;
}

.sort-dropdown {
  position: relative;
  height: 100%;
  display: inline-flex;
  align-items: center;
}

.sort-trigger {
  height: 100%;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  border: none;
  border-radius: 7px 0 0 7px;
  background: transparent;
  color: var(--asset-text);
  font-size: 12.5px;
  padding: 0 9px 0 11px;
  cursor: pointer;
  transition: background-color 0.14s ease;
}

.sort-trigger:hover {
  background: var(--asset-hover);
}

.sort-chevron {
  color: var(--asset-text-muted);
}

.sort-menu {
  position: absolute;
  top: calc(100% + 6px);
  right: 0;
  z-index: 60;
  min-width: 132px;
  padding: 5px;
  border-radius: 10px;
  background: #FFFFFF;
  border: 1px solid rgba(17, 17, 15, 0.1);
  box-shadow: 0 10px 26px rgba(17, 17, 15, 0.12);
}

html.dark .sort-menu {
  background: #242320;
  border-color: rgba(255, 255, 255, 0.12);
  box-shadow: 0 12px 30px rgba(0, 0, 0, 0.45);
}

.sort-option {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 7px 10px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--asset-text);
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
  transition: background-color 0.12s ease;
}

.sort-option:hover {
  background: #ECEAE4;
}

html.dark .sort-option:hover {
  background: #31302C;
}

.sort-option.is-active {
  color: var(--asset-accent);
  font-weight: 600;
}

.sort-dir-btn {
  width: 28px;
  height: 100%;
  border: none;
  border-radius: 0 7px 7px 0;
  border-left: 1px solid var(--asset-border);
  background: transparent;
  color: var(--asset-text-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.sort-dir-btn:hover {
  background: var(--asset-hover);
  color: var(--asset-text);
}

.import-btn {
  height: 32px;
  padding: 0 13px;
  border-radius: 8px;
  border: none;
  background: var(--asset-accent);
  color: #FFFFFF;
  font-size: 12.5px;
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  cursor: pointer;
  transition: opacity 0.15s ease, transform 0.12s ease;
}

.import-btn:hover:not(:disabled) {
  opacity: 0.92;
}

.import-btn:active:not(:disabled) {
  transform: scale(0.98);
}

.import-btn:disabled {
  opacity: 0.5;
  cursor: default;
}

/* Workspace split */
.asset-workspace {
  flex: 1;
  min-height: 0;
  display: flex;
  position: relative;
  overflow: hidden;
}

/* Left Sidebar */
.asset-sidebar {
  width: 228px;
  flex: none;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  background: var(--asset-surface);
  border-right: 1px solid var(--asset-border);
  min-height: 0;
}

.sidebar-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 12px 10px;
}

.sidebar-section-title {
  margin: 14px 10px 6px;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: var(--asset-text-muted);
}

.subject-nav-list {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.nav-row {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid transparent;
  background: transparent;
  color: var(--asset-text);
  font-size: 13px;
  cursor: pointer;
  text-align: left;
  transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
}

.nav-row:hover {
  background: var(--asset-hover);
}

.nav-row.is-active {
  background: var(--asset-accent-soft);
  color: var(--asset-accent);
  font-weight: 600;
}

.nav-row.is-drop-target {
  background: var(--asset-accent-soft);
  border-color: var(--asset-accent);
}

.nav-row-leading {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.nav-label {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.nav-count {
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  color: var(--asset-text-muted);
  flex-shrink: 0;
}

.sidebar-footer {
  flex: none;
  padding: 10px;
  border-top: 1px solid var(--asset-border);
}

.queue-entry-btn {
  width: 100%;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 9px 10px;
  border-radius: 9px;
  border: 1px solid var(--asset-border);
  background: var(--asset-surface-muted);
  color: var(--asset-text);
  font-size: 13px;
  cursor: pointer;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}

.queue-entry-btn:hover {
  background: var(--asset-hover);
}

.queue-entry-btn.is-active {
  background: var(--asset-accent-soft);
  border-color: var(--asset-accent-ring);
  color: var(--asset-accent);
  font-weight: 600;
}

.queue-badge {
  min-width: 20px;
  height: 20px;
  padding: 0 6px;
  border-radius: 999px;
  background: #D97706;
  color: #FFFFFF;
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.queue-badge.is-failed {
  background: #B91C1C;
}

/* Main Stage */
.asset-stage {
  flex: 1;
  min-width: 0;
  min-height: 0;
  position: relative;
  display: flex;
  flex-direction: column;
  background: #FAF9F6;
}

html.dark .asset-stage {
  background: #1C1C1A;
}

.grid-scroll,
.queue-stage-wrap {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 20px 24px 36px;
}

.queue-stage-wrap {
  max-width: 960px;
  width: 100%;
  margin: 0 auto;
}

.tile-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(116px, 126px));
  gap: 10px 12px;
  align-content: start;
}

.explorer-tile {
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 12px 8px 10px;
  border-radius: 10px;
  border: 1px solid transparent;
  background: transparent;
  cursor: pointer;
  outline: none;
  transition: background-color 0.14s ease, border-color 0.14s ease, opacity 0.14s ease;
}

.explorer-tile:hover {
  background: var(--asset-hover);
}

.explorer-tile.is-selected,
.explorer-tile.is-previewing {
  background: var(--asset-accent-soft);
  border-color: var(--asset-accent-ring);
}

.explorer-tile.is-drop-target {
  background: var(--asset-accent-soft);
  border-color: var(--asset-accent);
  box-shadow: 0 0 0 2px var(--asset-accent-soft);
}

.explorer-tile.is-dragging {
  opacity: 0.45;
}

.tile-glyph-wrap {
  position: relative;
  width: 60px;
  height: 60px;
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 10px;
}

.folder-svg {
  width: 58px;
  height: 50px;
}

.doc-svg {
  width: 50px;
  height: 56px;
}

.doc-body {
  fill: #FAF9F6;
  stroke: rgba(17, 17, 15, 0.12);
  stroke-width: 1.4;
}

html.dark .doc-body {
  fill: #2B2A27;
  stroke: rgba(255, 255, 255, 0.12);
}

.doc-fold {
  fill: #E6E3DB;
}

html.dark .doc-fold {
  fill: #3A3935;
}

.doc-line {
  fill: rgba(17, 17, 15, 0.14);
}

html.dark .doc-line {
  fill: rgba(255, 255, 255, 0.16);
}

.tone-pdf .doc-badge { fill: #C85A4A; }
.tone-ppt .doc-badge { fill: #C87D32; }
.tone-doc .doc-badge { fill: #4A729E; }
.tone-md .doc-badge { fill: #5E7559; }
.tone-other .doc-badge { fill: #7A7974; }

.doc-ext-label {
  fill: #FFFFFF;
  font-size: 8.5px;
  font-weight: 700;
  letter-spacing: 0.03em;
}

.status-dot {
  position: absolute;
  top: 2px;
  right: 2px;
  border-radius: 999px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.status-dot.is-processing {
  width: 10px;
  height: 10px;
  background: #D97706;
  box-shadow: 0 0 0 2px var(--asset-surface);
  animation: pulse-dot 1.8s ease-in-out infinite;
}

.status-dot.is-failed {
  width: 16px;
  height: 16px;
  background: #B91C1C;
  color: #FFFFFF;
  font-size: 10.5px;
  font-weight: 700;
  box-shadow: 0 0 0 2px var(--asset-surface);
}

@keyframes pulse-dot {
  0%, 100% {
    transform: scale(1);
    opacity: 0.95;
  }
  50% {
    transform: scale(1.22);
    opacity: 0.65;
  }
}

.tile-title {
  width: 100%;
  font-size: 12.5px;
  font-weight: 500;
  line-height: 1.38;
  text-align: center;
  color: var(--asset-text);
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
  min-height: 34px;
}

.tile-meta {
  width: 100%;
  margin-top: 4px;
  font-size: 11px;
  color: var(--asset-text-muted);
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  font-variant-numeric: tabular-nums;
}

/* Empty state */
.empty-stage {
  min-height: 360px;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: 36px 20px;
}

.empty-icon-box {
  width: 60px;
  height: 60px;
  border-radius: 16px;
  background: var(--asset-surface);
  border: 1px solid var(--asset-border);
  color: var(--asset-text-muted);
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 14px;
}

.empty-title {
  margin: 0;
  font-size: 14.5px;
  font-weight: 600;
  color: var(--asset-text);
}

.empty-hint {
  margin: 6px 0 18px;
  font-size: 12.5px;
  color: var(--asset-text-muted);
}

.empty-actions {
  display: flex;
  align-items: center;
  gap: 10px;
}

/* External Drag Drop Overlay */
.drop-overlay {
  position: absolute;
  inset: 14px;
  z-index: 20;
  border-radius: 14px;
  border: 2px dashed var(--asset-accent);
  background: rgba(247, 246, 243, 0.88);
  backdrop-filter: blur(4px);
  display: flex;
  align-items: center;
  justify-content: center;
  pointer-events: none;
}

html.dark .drop-overlay {
  background: rgba(24, 24, 22, 0.88);
}

.drop-overlay-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
  color: var(--asset-accent);
  text-align: center;
}

.drop-overlay-title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
  color: var(--asset-text);
}

.drop-overlay-sub {
  margin: 0;
  font-size: 12.5px;
  color: var(--asset-text-muted);
}

/* Right Preview Drawer */
.preview-drawer {
  width: clamp(460px, 46vw, 720px);
  flex: none;
  height: 100%;
  min-height: 0;
  background: var(--asset-surface);
  border-left: 1px solid var(--asset-border);
  box-shadow: -8px 0 24px rgba(17, 17, 15, 0.06);
  display: flex;
  flex-direction: column;
  z-index: 15;
}

html.dark .preview-drawer {
  box-shadow: -8px 0 28px rgba(0, 0, 0, 0.35);
}

.drawer-workspace-btn {
  height: 28px;
  padding: 0 10px;
  border-radius: 7px;
  border: 1px solid var(--asset-accent-ring);
  background: var(--asset-accent-soft);
  color: var(--asset-accent);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  white-space: nowrap;
  transition: background-color 0.14s ease;
}

.drawer-workspace-btn:hover {
  background: rgba(107, 123, 92, 0.22);
}

.drawer-close-btn {
  width: 28px;
  height: 28px;
  border-radius: 7px;
  border: 1px solid var(--asset-border);
  background: transparent;
  color: var(--asset-text-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.drawer-close-btn:hover {
  background: var(--asset-hover);
  color: var(--asset-text);
}

.drawer-slide-enter-active,
.drawer-slide-leave-active {
  transition: transform 0.2s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.2s ease;
}

.drawer-slide-enter-from,
.drawer-slide-leave-to {
  transform: translateX(24px);
  opacity: 0;
}

/* Context Menu */
.ctx-menu {
  position: fixed;
  z-index: 9999;
  min-width: 176px;
  padding: 5px;
  border-radius: 10px;
  background: #FFFFFF;
  border: 1px solid rgba(17, 17, 15, 0.1);
  box-shadow: 0 10px 28px rgba(17, 17, 15, 0.14);
  color: #1A1A18;
}

html.dark .ctx-menu {
  background: #242320;
  border-color: rgba(255, 255, 255, 0.12);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
  color: #E5E5E0;
}

.ctx-header {
  padding: 6px 10px;
  font-size: 11.5px;
  font-weight: 600;
  color: #686862;
}

html.dark .ctx-header {
  color: #9B9A93;
}

.ctx-item {
  width: 100%;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font-size: 12.5px;
  text-align: left;
  cursor: pointer;
  transition: background-color 0.12s ease;
}

.ctx-item:hover {
  background: #ECEAE4;
}

html.dark .ctx-item:hover {
  background: #31302C;
}

.ctx-item.has-submenu {
  justify-content: flex-start;
}

.ctx-arrow {
  margin-left: auto;
  opacity: 0.65;
}

.ctx-item.is-danger {
  color: #B91C1C;
}

html.dark .ctx-item.is-danger {
  color: #F87171;
}

.ctx-divider {
  height: 1px;
  margin: 4px 6px;
  background: rgba(17, 17, 15, 0.08);
}

html.dark .ctx-divider {
  background: rgba(255, 255, 255, 0.09);
}

.ctx-submenu-anchor {
  position: relative;
}

.ctx-submenu {
  position: absolute;
  top: -5px;
  left: calc(100% + 4px);
  min-width: 168px;
  max-height: 240px;
  overflow-y: auto;
  padding: 5px;
  border-radius: 10px;
  background: #FFFFFF;
  border: 1px solid rgba(17, 17, 15, 0.1);
  box-shadow: 0 10px 28px rgba(17, 17, 15, 0.14);
}

.ctx-submenu.flip-left {
  left: auto;
  right: calc(100% + 4px);
}

html.dark .ctx-submenu {
  background: #242320;
  border-color: rgba(255, 255, 255, 0.12);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
}

.ctx-subject-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ctx-empty {
  padding: 8px 10px;
  font-size: 12px;
  color: #9B9A93;
}

/* Modals */
.dialog-form {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.dialog-label {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--asset-text-muted);
}

.dialog-input {
  height: 36px;
  padding: 0 12px;
  border-radius: 8px;
  border: 1px solid rgba(17, 17, 15, 0.15);
  background: #FFFFFF;
  color: #1A1A18;
  font-size: 13.5px;
  outline: none;
}

.dialog-input:focus {
  border-color: #6B7B5C;
}

html.dark .dialog-input {
  background: #2C2B28;
  border-color: rgba(255, 255, 255, 0.15);
  color: #E5E5E0;
}

html.dark .dialog-input:focus {
  border-color: #8DA17B;
}

.delete-confirm-copy {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.6;
  color: var(--asset-text);
}

.dialog-footer {
  display: flex;
  justify-content: flex-end;
  gap: 8px;
}

.secondary-btn {
  height: 32px;
  padding: 0 12px;
  border-radius: 8px;
  border: 1px solid var(--asset-border);
  background: transparent;
  color: var(--asset-text);
  font-size: 12.5px;
  cursor: pointer;
}

.secondary-btn:hover:not(:disabled) {
  background: var(--asset-hover);
}

.danger-btn {
  height: 32px;
  padding: 0 14px;
  border-radius: 8px;
  border: none;
  background: #B91C1C;
  color: #FFFFFF;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
}

.danger-btn:hover:not(:disabled) {
  opacity: 0.92;
}

.danger-btn:disabled {
  opacity: 0.55;
  cursor: default;
}

@media (max-width: 960px) {
  .asset-topbar {
    padding: 0 12px;
    gap: 10px;
  }

  .search-box {
    width: 150px;
  }

  .asset-sidebar {
    width: 176px;
  }

  .grid-scroll,
  .queue-stage-wrap {
    padding: 14px;
  }

  .tile-grid {
    grid-template-columns: repeat(auto-fill, minmax(126px, 1fr));
    gap: 10px;
  }

  .preview-drawer {
    position: absolute;
    inset: 0;
    width: 100%;
  }
}
</style>
