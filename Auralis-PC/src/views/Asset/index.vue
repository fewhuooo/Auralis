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
          :title="t({ 'zh-CN': '返回资料库根目录', en: 'Back to library root', ja: 'ライブラリルートに戻る' })"
          :aria-label="t({ 'zh-CN': '返回上一级', en: 'Go back', ja: '戻る' })"
          @click="navigateToAll"
        >
          <IconArrowLeft :size="16" :stroke-width="2" />
        </button>

        <nav class="breadcrumbs" :aria-label="t({ 'zh-CN': '资料库路径', en: 'Library breadcrumb', ja: 'ライブラリのパンくずリスト' })">
          <button
            type="button"
            class="crumb-btn"
            :class="{ 'is-current': activeNav.kind === 'all' }"
            @click="navigateToAll"
          >
            {{ t({ 'zh-CN': '资料库', en: 'Library', ja: 'ライブラリ' }) }}
          </button>

          <template v-if="activeNav.kind === 'subject'">
            <span class="crumb-sep" aria-hidden="true">/</span>
            <span class="crumb-current" :title="currentSubject?.name || t({ 'zh-CN': '学科文件夹', en: 'Subject folder', ja: '科目フォルダ' })">
              {{ currentSubject?.name || t({ 'zh-CN': '学科文件夹', en: 'Subject folder', ja: '科目フォルダ' }) }}
            </span>
          </template>
        </nav>
      </div>

      <div class="topbar-actions">
        <label class="search-box">
          <IconSearch :size="14" :stroke-width="1.9" class="search-icon" />
          <input
            v-model="searchQuery"
            type="text"
            class="search-input"
            :placeholder="t({ 'zh-CN': '搜索文件或学科...', en: 'Search files or subjects…', ja: 'ファイルや科目を検索…' })"
            :aria-label="t({ 'zh-CN': '搜索文件或学科', en: 'Search files or subjects', ja: 'ファイルや科目を検索' })"
          />
          <button
            v-if="searchQuery"
            type="button"
            class="search-clear"
            :aria-label="t({ 'zh-CN': '清空搜索', en: 'Clear search', ja: '検索をクリア' })"
            @click="searchQuery = ''"
          >
            <IconX :size="12" :stroke-width="2.2" />
          </button>
        </label>

        <div ref="sortDropdownRef" class="sort-group">
          <div class="sort-dropdown">
            <button
              type="button"
              class="sort-trigger"
              aria-haspopup="listbox"
              :aria-expanded="showSortMenu"
              :aria-label="t({ 'zh-CN': '排序字段', en: 'Sort by', ja: '並び替え項目' })"
              @click="showSortMenu = !showSortMenu"
            >
              <span>{{ activeSortLabel }}</span>
              <IconChevronDown :size="13" :stroke-width="2" class="sort-chevron" />
            </button>
            <div v-if="showSortMenu" class="sort-menu" role="listbox" :aria-label="t({ 'zh-CN': '排序方式', en: 'Sort options', ja: '並び替え方法' })">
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
                <span>{{ t(option.label) }}</span>
                <IconCheck v-if="sortField === option.field" :size="14" :stroke-width="2.2" />
              </button>
            </div>
          </div>
          <button
            type="button"
            class="sort-dir-btn"
            :title="sortAscending ? t({ 'zh-CN': '升序', en: 'Ascending', ja: '昇順' }) : t({ 'zh-CN': '降序', en: 'Descending', ja: '降順' })"
            :aria-label="sortAscending ? t({ 'zh-CN': '切换为降序', en: 'Switch to descending', ja: '降順に切り替え' }) : t({ 'zh-CN': '切换为升序', en: 'Switch to ascending', ja: '昇順に切り替え' })"
            @click="sortAscending = !sortAscending"
          >
            <IconSortAscending v-if="sortAscending" :size="15" :stroke-width="1.9" />
            <IconSortDescending v-else :size="15" :stroke-width="1.9" />
          </button>
        </div>

        <button
          type="button"
          class="import-btn"
          :disabled="isUploading"
          @click="openImportDialog()"
        >
          <IconPlus :size="15" :stroke-width="2.2" />
          <span>{{ t({ 'zh-CN': '导入', en: 'Import', ja: '取り込み' }) }}</span>
        </button>
      </div>
    </header>

    <!-- Main two-column explorer + right slide-over preview drawer -->
    <div class="asset-workspace">
      <aside class="asset-sidebar" :aria-label="t({ 'zh-CN': '资料库导航', en: 'Library navigation', ja: 'ライブラリナビゲーション' })">
        <div class="sidebar-scroll">
          <button
            type="button"
            class="nav-row"
            :class="{ 'is-active': activeNav.kind === 'all' }"
            @click="navigateToAll"
          >
            <span class="nav-row-leading">
              <IconFiles :size="16" :stroke-width="1.9" />
              <span class="nav-label">{{ t({ 'zh-CN': '全部资料', en: 'All materials', ja: 'すべての資料' }) }}</span>
            </span>
            <span class="nav-count">{{ totalItemCount }}</span>
          </button>

          <div class="sidebar-section-title">{{ t({ 'zh-CN': '学科文件夹', en: 'Subject folders', ja: '科目フォルダ' }) }}</div>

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
              <span class="nav-count">{{ subjectSortStats.get(subject.id)?.totalCount || 0 }}</span>
            </button>
          </div>
        </div>

        <div class="sidebar-footer">
          <button
            ref="queueTriggerRef"
            type="button"
            class="queue-entry-btn"
            :class="{
              'is-active': isQueueDrawerOpen,
              'has-failed': queueStats.failed > 0,
            }"
            :aria-expanded="isQueueDrawerOpen"
            aria-controls="asset-queue-drawer"
            @click="toggleQueueDrawer"
          >
            <span class="nav-row-leading">
              <IconActivity :size="16" :stroke-width="1.9" />
              <span class="nav-label">{{ t({ 'zh-CN': '文件解析队列', en: 'Processing queue', ja: '処理キュー' }) }}</span>
            </span>
            <span class="queue-entry-trailing">
              <span
                v-if="queueStats.total > 0"
                class="queue-badge"
                :class="{ 'is-failed': queueStats.failed > 0 }"
              >
                {{ queueStats.total }}
              </span>
              <IconChevronDown
                :size="14"
                :stroke-width="2"
                class="queue-chevron"
                :class="{ 'is-open': isQueueDrawerOpen }"
              />
            </span>
          </button>
        </div>
      </aside>

      <main class="asset-stage" @click.self="handleStageBackgroundClick">
        <!-- Medium-Icon Grid Explorer -->
        <div class="grid-scroll" @click.self="handleStageBackgroundClick">
          <div
            v-if="visibleSubjectFolders.length === 0 && displayedItems.length === 0"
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
                {{ t({ 'zh-CN': '清除搜索条件', en: 'Clear search', ja: '検索をクリア' }) }}
              </button>
              <button
                type="button"
                class="import-btn"
                :disabled="isUploading"
                @click="openImportDialog()"
              >
                <IconPlus :size="14" :stroke-width="2.2" />
                <span>{{ t({ 'zh-CN': '导入资料文件', en: 'Import file', ja: '資料を取り込む' }) }}</span>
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
              <div class="tile-meta">{{ formatFolderMeta(subject.id) }}</div>
            </div>

            <!-- Source files and MD notes in medium-icon cards -->
            <div
              v-for="item in displayedItems"
              :key="item.key"
              class="explorer-tile file-tile"
              :class="{
                'is-selected': selectedItemKeySet.has(item.key),
                'is-previewing': activePreviewKey === item.key,
                'is-dragging': draggingItemKeySet.has(item.key),
              }"
              tabindex="0"
              :draggable="item.kind === 'file' || item.note.noteKind === 'STANDALONE'"
              @click.stop="handleItemClick($event, item)"
              @dblclick.stop="openItemPreview(item)"
              @contextmenu.prevent.stop="openItemContextMenu($event, item)"
              @keydown.enter.prevent="openItemPreview(item)"
              @dragstart="handleItemDragStart($event, item)"
              @dragend="handleItemDragEnd"
            >
              <div class="tile-glyph-wrap">
                <svg
                  class="doc-svg"
                  :class="item.kind === 'note' ? 'tone-md' : `tone-${resolveIconTone(item.file)}`"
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
                    {{ item.kind === 'note' ? 'MD' : formatExtBadge(item.file) }}
                  </text>
                </svg>

                <!-- Non-READY status dot/badge only for file sources -->
                <template v-if="item.kind === 'file'">
                  <span
                    v-if="getIngestionStateKind(item.file) === 'processing'"
                    class="status-dot is-processing"
                    :title="getIngestionTooltip(item.file)"
                  />
                  <span
                    v-else-if="getIngestionStateKind(item.file) === 'failed'"
                    class="status-dot is-failed"
                    :title="getIngestionTooltip(item.file)"
                  >
                    !
                  </span>
                </template>
              </div>

              <div class="tile-title" :title="item.title">{{ item.title }}</div>
              <div class="tile-meta" :title="formatExplorerItemMeta(item)">
                {{ formatExplorerItemMeta(item) }}
              </div>
            </div>
          </div>
        </div>

        <!-- External OS Drag-Drop Overlay -->
        <div v-if="isExternalDragOver" class="drop-overlay" aria-hidden="true">
          <div class="drop-overlay-card">
            <IconUpload :size="26" :stroke-width="1.8" />
            <p class="drop-overlay-title">{{ t({ 'zh-CN': '松开即可导入资料', en: 'Drop files to import', ja: 'ドロップして資料を取り込む' }) }}</p>
            <p class="drop-overlay-sub">
              {{
                activeNav.kind === 'subject' && currentSubject
                  ? t({ 'zh-CN': '将按顺序确认导入到「{subject}」', en: 'Files will be imported sequentially to "{subject}"', ja: '「{subject}」へ順に取り込みます' }, { subject: currentSubject.name })
                  : t({ 'zh-CN': '支持多文件队列逐个确认学科与名称', en: 'Confirm subject and file name sequentially for multiple files', ja: '複数ファイルを順番に科目と名前を確認して取り込めます' })
              }}
            </p>
          </div>
        </div>
      </main>

      <!-- Right Slide-Over Preview Drawer -->
      <Transition name="drawer-slide">
        <aside
          v-if="(previewFile && previewSource) || previewNote"
          class="preview-drawer"
          :aria-label="previewNote ? t({ 'zh-CN': '笔记预览', en: 'Note preview', ja: 'ノートプレビュー' }) : t({ 'zh-CN': '文件预览', en: 'File preview', ja: 'ファイルプレビュー' })"
        >
          <FilePreview
            v-if="previewFile && previewSource"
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
                <span>{{ t({ 'zh-CN': '在工作区打开 →', en: 'Open in workspace →', ja: 'ワークスペースで開く →' }) }}</span>
              </button>
              <button
                type="button"
                class="drawer-close-btn"
                :aria-label="t({ 'zh-CN': '关闭预览', en: 'Close preview', ja: 'プレビューを閉じる' })"
                :title="t({ 'zh-CN': '关闭预览', en: 'Close preview', ja: 'プレビューを閉じる' })"
                @click="closePreviewDrawer"
              >
                <IconX :size="15" :stroke-width="2.1" />
              </button>
            </template>
          </FilePreview>

          <section v-else-if="previewNote" class="note-preview-panel">
            <header class="note-preview-header">
              <div class="note-preview-title-wrap">
                <span class="note-kind-chip">{{ formatNoteKindLabel(previewNote) }}</span>
                <h3 class="note-preview-title" :title="previewNote.title">{{ previewNote.title }}</h3>
              </div>
              <div class="note-preview-actions">
                <button
                  type="button"
                  class="drawer-workspace-btn"
                  @click="openNoteInWorkspace(previewNote)"
                >
                  <span>{{ t({ 'zh-CN': '在工作区打开 →', en: 'Open in workspace →', ja: 'ワークスペースで開く →' }) }}</span>
                </button>
                <button
                  type="button"
                  class="drawer-close-btn"
                  :aria-label="t({ 'zh-CN': '关闭预览', en: 'Close preview', ja: 'プレビューを閉じる' })"
                  :title="t({ 'zh-CN': '关闭预览', en: 'Close preview', ja: 'プレビューを閉じる' })"
                  @click="closePreviewDrawer"
                >
                  <IconX :size="15" :stroke-width="2.1" />
                </button>
              </div>
            </header>
            <div class="note-preview-body">
              <article
                v-if="previewNote.contentMarkdown.trim()"
                class="note-markdown-body markdown-body"
                v-html="renderedPreviewNoteHtml"
              />
              <div v-else class="note-preview-empty">
                {{ t({ 'zh-CN': '暂无笔记正文内容，点击右上角「在工作区打开 →」即可开始撰写。', en: 'No note content yet. Select "Open in workspace →" to start writing.', ja: 'まだ本文がありません。右上の「ワークスペースで開く →」から書き始められます。' }) }}
              </div>
            </div>
          </section>
        </aside>
      </Transition>

      <!-- Bottom-left slide-up processing queue drawer -->
      <Transition name="queue-drawer-slide">
        <aside
          v-if="isQueueDrawerOpen"
          id="asset-queue-drawer"
          ref="queueDrawerRef"
          class="queue-floating-drawer"
          :aria-label="t({ 'zh-CN': '文件解析队列', en: 'Processing queue', ja: '処理キュー' })"
        >
          <header class="queue-drawer-head">
            <div class="queue-drawer-title-group">
              <IconActivity :size="15" :stroke-width="2" />
              <span class="queue-drawer-title">{{ t({ 'zh-CN': '文件解析队列', en: 'Processing queue', ja: '処理キュー' }) }}</span>
              <span
                v-if="queueStats.total > 0"
                class="queue-badge"
                :class="{ 'is-failed': queueStats.failed > 0 }"
              >
                {{ queueStats.total }}
              </span>
            </div>
            <div class="queue-drawer-actions">
              <button
                type="button"
                class="queue-drawer-icon-btn"
                :title="t({ 'zh-CN': '刷新解析进度', en: 'Refresh progress', ja: '進捗を更新' })"
                :aria-label="t({ 'zh-CN': '刷新解析进度', en: 'Refresh progress', ja: '進捗を更新' })"
                :disabled="isRefreshingQueue || docStore.loading || !docStore.isRuntimeAvailable"
                @click="refreshQueueDrawer"
              >
                <IconRefresh
                  :size="14"
                  :stroke-width="2"
                  :class="{ 'is-spinning': isRefreshingQueue || docStore.loading }"
                />
              </button>
              <button
                type="button"
                class="queue-drawer-icon-btn"
                :title="t({ 'zh-CN': '收起解析队列', en: 'Collapse queue', ja: 'キューを閉じる' })"
                :aria-label="t({ 'zh-CN': '关闭文件解析队列', en: 'Close processing queue', ja: '処理キューを閉じる' })"
                @click="closeQueueDrawer"
              >
                <IconX :size="14" :stroke-width="2" />
              </button>
            </div>
          </header>
          <div class="queue-drawer-body">
            <DocumentProcessingCenter hide-header />
          </div>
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
            <span>{{ t({ 'zh-CN': '打开预览', en: 'Open preview', ja: 'プレビューを開く' }) }}</span>
          </button>
          <button type="button" class="ctx-item" @click="runCtxOpenWorkspace(contextMenu.file)">
            <IconArrowUpRight :size="14" />
            <span>{{ t({ 'zh-CN': '在工作区打开', en: 'Open in workspace', ja: 'ワークスペースで開く' }) }}</span>
          </button>
          <button type="button" class="ctx-item" :disabled="isExporting" @click="runCtxExportItems([wrapFileItem(contextMenu.file)])">
            <IconDownload :size="14" />
            <span>{{ t({ 'zh-CN': '导出原文件', en: 'Export original file', ja: '元のファイルを書き出す' }) }}</span>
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
              <span>{{ t({ 'zh-CN': '移动到学科', en: 'Move to subject', ja: '科目へ移動' }) }}</span>
              <IconChevronRight :size="13" class="ctx-arrow" />
            </button>

            <div
              v-if="showMoveSubmenu"
              class="ctx-submenu"
              :class="{ 'flip-left': submenuFlipLeft }"
            >
              <button
                v-for="subject in getMoveTargetsForItems([wrapFileItem(contextMenu.file)])"
                :key="subject.id"
                type="button"
                class="ctx-item"
                :disabled="isMoving"
                @click="runCtxMoveItems([`file:${contextMenu.file.id}`], subject.id)"
              >
                <span class="ctx-subject-name">{{ subject.name }}</span>
              </button>
              <div v-if="getMoveTargetsForItems([wrapFileItem(contextMenu.file)]).length === 0" class="ctx-empty">
                {{ t({ 'zh-CN': '暂无其他学科', en: 'No other subjects', ja: '他の科目がありません' }) }}
              </div>
            </div>
          </div>

          <button
            type="button"
            class="ctx-item"
            @click="runCtxRename({ kind: 'file', id: contextMenu.file.id, title: contextMenu.file.name })"
          >
            <IconEdit :size="14" />
            <span>{{ t({ 'zh-CN': '重命名', en: 'Rename', ja: '名前を変更' }) }}</span>
          </button>
          <button
            v-if="canReparseFile(contextMenu.file)"
            type="button"
            class="ctx-item"
            :disabled="reparsingSourceIds.has(contextMenu.file.id)"
            @click="runCtxReparse(contextMenu.file)"
          >
            <IconRefresh :size="14" />
            <span>{{ t({ 'zh-CN': '重新解析', en: 'Reprocess', ja: '再解析' }) }}</span>
          </button>
          <div class="ctx-divider" />
          <button type="button" class="ctx-item is-danger" @click="runCtxRequestDelete([wrapFileItem(contextMenu.file)])">
            <IconTrash :size="14" />
            <span>{{ t({ 'zh-CN': '删除', en: 'Delete', ja: '削除' }) }}</span>
          </button>
        </template>

        <!-- Single MD note menu -->
        <template v-else-if="contextMenu.kind === 'note'">
          <button type="button" class="ctx-item" @click="runCtxPreviewNote(contextMenu.note)">
            <IconEye :size="14" />
            <span>{{ t({ 'zh-CN': '打开预览', en: 'Open preview', ja: 'プレビューを開く' }) }}</span>
          </button>
          <button type="button" class="ctx-item" @click="runCtxOpenNoteWorkspace(contextMenu.note)">
            <IconArrowUpRight :size="14" />
            <span>{{ t({ 'zh-CN': '在工作区打开', en: 'Open in workspace', ja: 'ワークスペースで開く' }) }}</span>
          </button>
          <button type="button" class="ctx-item" :disabled="isExporting" @click="runCtxExportItems([wrapNoteItem(contextMenu.note)])">
            <IconDownload :size="14" />
            <span>{{ t({ 'zh-CN': '导出 .md 文件', en: 'Export .md file', ja: '.md ファイルを書き出す' }) }}</span>
          </button>

          <div
            v-if="contextMenu.note.noteKind === 'STANDALONE'"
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
              <span>{{ t({ 'zh-CN': '移动到学科', en: 'Move to subject', ja: '科目へ移動' }) }}</span>
              <IconChevronRight :size="13" class="ctx-arrow" />
            </button>

            <div
              v-if="showMoveSubmenu"
              class="ctx-submenu"
              :class="{ 'flip-left': submenuFlipLeft }"
            >
              <button
                v-for="subject in getMoveTargetsForItems([wrapNoteItem(contextMenu.note)])"
                :key="subject.id"
                type="button"
                class="ctx-item"
                :disabled="isMoving"
                @click="runCtxMoveItems([`note:${contextMenu.note.id}`], subject.id)"
              >
                <span class="ctx-subject-name">{{ subject.name }}</span>
              </button>
              <div v-if="getMoveTargetsForItems([wrapNoteItem(contextMenu.note)]).length === 0" class="ctx-empty">
                {{ t({ 'zh-CN': '暂无其他学科', en: 'No other subjects', ja: '他の科目がありません' }) }}
              </div>
            </div>
          </div>

          <button
            type="button"
            class="ctx-item"
            @click="runCtxRename({ kind: 'note', id: contextMenu.note.id, title: contextMenu.note.title })"
          >
            <IconEdit :size="14" />
            <span>{{ t({ 'zh-CN': '重命名', en: 'Rename', ja: '名前を変更' }) }}</span>
          </button>
          <div class="ctx-divider" />
          <button type="button" class="ctx-item is-danger" @click="runCtxRequestDelete([wrapNoteItem(contextMenu.note)])">
            <IconTrash :size="14" />
            <span>{{ t({ 'zh-CN': '删除', en: 'Delete', ja: '削除' }) }}</span>
          </button>
        </template>

        <!-- Batch multi-item menu -->
        <template v-else-if="contextMenu.kind === 'batch'">
          <div class="ctx-header">{{ t({ 'zh-CN': '已选中 {count} 项', en: '{count} selected', ja: '{count} 件選択中' }, { count: contextMenu.items.length }) }}</div>
          <button type="button" class="ctx-item" :disabled="isExporting" @click="runCtxExportItems(contextMenu.items)">
            <IconDownload :size="14" />
            <span>{{ t({ 'zh-CN': '批量导出', en: 'Export selected', ja: '一括書き出し' }) }}</span>
          </button>

          <div
            v-if="getMovableItems(contextMenu.items).length > 0"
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
              <span>{{ t({ 'zh-CN': '批量移动学科', en: 'Move selected to subject', ja: '選択項目を科目へ移動' }) }}</span>
              <IconChevronRight :size="13" class="ctx-arrow" />
            </button>

            <div
              v-if="showMoveSubmenu"
              class="ctx-submenu"
              :class="{ 'flip-left': submenuFlipLeft }"
            >
              <button
                v-for="subject in getMoveTargetsForItems(getMovableItems(contextMenu.items))"
                :key="subject.id"
                type="button"
                class="ctx-item"
                :disabled="isMoving"
                @click="runCtxMoveItems(contextMenu.items.map(item => item.key), subject.id)"
              >
                <span class="ctx-subject-name">{{ subject.name }}</span>
              </button>
              <div v-if="getMoveTargetsForItems(getMovableItems(contextMenu.items)).length === 0" class="ctx-empty">
                {{ t({ 'zh-CN': '暂无可移动目标学科', en: 'No target subjects available', ja: '移動先の科目がありません' }) }}
              </div>
            </div>
          </div>

          <div class="ctx-divider" />
          <button type="button" class="ctx-item is-danger" @click="runCtxRequestDelete(contextMenu.items)">
            <IconTrash :size="14" />
            <span>{{ t({ 'zh-CN': '批量删除', en: 'Delete selected', ja: '一括削除' }) }}</span>
          </button>
        </template>

        <!-- Subject folder menu -->
        <template v-else-if="contextMenu.kind === 'folder'">
          <button type="button" class="ctx-item" @click="runCtxEnterFolder(contextMenu.subject.id)">
            <IconFolderOpen :size="14" />
            <span>{{ t({ 'zh-CN': '打开文件夹', en: 'Open folder', ja: 'フォルダを開く' }) }}</span>
          </button>
          <button type="button" class="ctx-item" @click="runCtxEnterSubjectWorkspace(contextMenu.subject.id)">
            <IconArrowUpRight :size="14" />
            <span>{{ t({ 'zh-CN': '进入工作区', en: 'Open workspace', ja: 'ワークスペースへ' }) }}</span>
          </button>
          <button type="button" class="ctx-item" :disabled="isUploading" @click="runCtxImportToSubject(contextMenu.subject.id)">
            <IconPlus :size="14" />
            <span>{{ t({ 'zh-CN': '导入到此学科', en: 'Import to this subject', ja: 'この科目に取り込む' }) }}</span>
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
      :title="renameTarget?.kind === 'note' ? t({ 'zh-CN': '重命名笔记', en: 'Rename note', ja: 'ノートの名前を変更' }) : t({ 'zh-CN': '重命名文件', en: 'Rename file', ja: 'ファイル名を変更' })"
      size="sm"
      :prevent-close="isRenaming"
    >
      <form id="asset-rename-form" class="dialog-form" @submit.prevent="submitRename">
        <label class="dialog-label" for="asset-rename-input">
          {{ renameTarget?.kind === 'note' ? t({ 'zh-CN': '笔记标题', en: 'Note title', ja: 'ノートタイトル' }) : t({ 'zh-CN': '文件名称', en: 'File name', ja: 'ファイル名' }) }}
        </label>
        <input
          id="asset-rename-input"
          ref="renameInputRef"
          v-model="renameDraft"
          type="text"
          maxlength="240"
          class="dialog-input"
          :placeholder="renameTarget?.kind === 'note' ? t({ 'zh-CN': '请输入新的笔记标题', en: 'Enter new note title', ja: '新しいノートタイトルを入力' }) : t({ 'zh-CN': '请输入新的文件名称', en: 'Enter new file name', ja: '新しいファイル名を入力' })"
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
            {{ t({ 'zh-CN': '取消', en: 'Cancel', ja: 'キャンセル' }) }}
          </button>
          <button
            type="submit"
            form="asset-rename-form"
            class="import-btn"
            :disabled="isRenaming || !renameDraft.trim()"
          >
            {{ isRenaming ? t({ 'zh-CN': '保存中...', en: 'Saving…', ja: '保存中…' }) : t({ 'zh-CN': '保存名称', en: 'Save', ja: '保存' }) }}
          </button>
        </div>
      </template>
    </ModalShell>

    <!-- Delete Confirm Modal -->
    <ModalShell
      v-model="showDeleteModal"
      :title="deleteTargets.length > 1 ? t({ 'zh-CN': '批量删除项目', en: 'Delete selected items', ja: '選択項目を一括削除' }) : (deleteTargets[0]?.kind === 'note' ? t({ 'zh-CN': '删除笔记', en: 'Delete note', ja: 'ノートを削除' }) : t({ 'zh-CN': '删除文件', en: 'Delete file', ja: 'ファイルを削除' }))"
      size="sm"
      :prevent-close="isDeleting"
    >
      <p class="delete-confirm-copy">
        <template v-if="deleteTargets.length === 1 && deleteTargets[0].kind === 'note'">
          {{ t({ 'zh-CN': '确定将笔记「{name}」移出资料库吗？删除后工作区与云端同步记录将一并移除。', en: 'Remove note "{name}" from your library? It will also be removed from the workspace and synced across devices.', ja: 'ノート「{name}」をライブラリから削除しますか？ワークスペースと同期済みデータからも削除されます。' }, { name: deleteTargets[0].title }) }}
        </template>
        <template v-else-if="deleteTargets.length === 1">
          {{ t({ 'zh-CN': '确定将「{name}」移出资料库吗？该文件关联的文档索引将同步清理。', en: 'Remove "{name}" from your library? Its document index will also be cleaned up.', ja: '「{name}」をライブラリから削除しますか？関連するドキュメント索引も削除されます。' }, { name: deleteTargets[0].title }) }}
        </template>
        <template v-else>
          {{ t({ 'zh-CN': '确定删除选中的 {count} 个项目吗？关联的文档索引或笔记记录将一并移除。', en: 'Delete {count} selected items? Their associated document indexes and notes will also be removed.', ja: '選択した {count} 件の項目を削除しますか？関連する索引とノート記録も削除されます。' }, { count: deleteTargets.length }) }}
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
            {{ t({ 'zh-CN': '取消', en: 'Cancel', ja: 'キャンセル' }) }}
          </button>
          <button
            type="button"
            class="danger-btn"
            :disabled="isDeleting"
            @click="confirmDeleteItems"
          >
            {{ isDeleting ? t({ 'zh-CN': '删除中...', en: 'Deleting…', ja: '削除中…' }) : t({ 'zh-CN': '确认删除', en: 'Delete', ja: '削除する' }) }}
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
import { locale, t, type Message } from '@/i18n'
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
import { hasOpenModals, hasVisibleExternalOverlay } from '@/components/modal/modalManager'
import { useAuthStore } from '@/store/useAuthStore'
import { useAssetStore } from '@/store/useAssetStore'
import { useDocumentProcessingStore } from '@/store/useDocumentProcessingStore'
import { useNoteStore } from '@/store/useNoteStore'
import { useSourceStore } from '@/store/useSourceStore'
import { useSubjectStore } from '@/store/useSubjectStore'
import { subscribeProjectionChange } from '@/services/localProjectionEvents'
import { sourcePhaseLabel } from '@/utils/documentProcessingStatus'
import {
  getFileExtension,
  SUPPORTED_UPLOAD_EXTENSIONS,
  validateUploadFile,
} from '@/utils/filePreview'
import { renderMarkdown } from '@/utils/markdown'
import { dedupeActiveSubjectSources } from '@/utils/statsMetrics'
import { getSubjectIconComponent } from '@/utils/subjectIcon'

type SourceFileModel = ReturnType<typeof useSourceStore>['sources'][number]
type SubjectModel = ReturnType<typeof useSubjectStore>['subjects'][number]
type NoteItemModel = ReturnType<typeof useNoteStore>['notes'][number]

type ExplorerItem =
  | {
      kind: 'file'
      key: string
      id: string
      subjectId: string
      title: string
      updatedAt?: string
      createdAt?: string
      byteSize: number
      file: SourceFileModel
    }
  | {
      kind: 'note'
      key: string
      id: string
      subjectId: string
      title: string
      updatedAt?: string
      createdAt?: string
      byteSize: number
      note: NoteItemModel
    }

type NavState =
  | { kind: 'all' }
  | { kind: 'subject'; subjectId: string }

type SortField = 'updated' | 'name' | 'size'

type ContextMenuState =
  | { kind: 'file'; x: number; y: number; file: SourceFileModel }
  | { kind: 'note'; x: number; y: number; note: NoteItemModel }
  | { kind: 'batch'; x: number; y: number; items: ExplorerItem[] }
  | { kind: 'folder'; x: number; y: number; subject: SubjectModel }

type PreviewTarget =
  | { kind: 'file'; id: string }
  | { kind: 'note'; id: string }

type RenameTarget = {
  kind: 'file' | 'note'
  id: string
}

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
const noteStore = useNoteStore()
const assetStore = useAssetStore()
const docStore = useDocumentProcessingStore()

const activeNav = ref<NavState>({ kind: 'all' })
const searchQuery = ref('')
const sortField = ref<SortField>('updated')
const sortAscending = ref(false)

const selectedItemKeys = ref<string[]>([])
const selectionAnchorKey = ref<string | null>(null)
const selectedFolderId = ref<string | null>(null)
const previewTarget = ref<PreviewTarget | null>(null)

const draggedItemKeys = ref<string[]>([])
const dragOverSubjectId = ref<string | null>(null)
const externalDragDepth = ref(0)
const isExternalDragOver = ref(false)

const sortDropdownRef = ref<HTMLElement | null>(null)
const contextMenuRef = ref<HTMLElement | null>(null)
const renameInputRef = ref<HTMLInputElement | null>(null)
const queueDrawerRef = ref<HTMLElement | null>(null)
const queueTriggerRef = ref<HTMLElement | null>(null)

const SORT_OPTIONS: Array<{ field: SortField; label: Message }> = [
  { field: 'updated', label: { 'zh-CN': '最近修改', en: 'Last modified', ja: '更新日時' } },
  { field: 'name', label: { 'zh-CN': '名称', en: 'Name', ja: '名前' } },
  { field: 'size', label: { 'zh-CN': '文件大小', en: 'File size', ja: 'サイズ' } },
]

const NOTE_TYPE_KEYWORDS = new Set(['md', '.md', 'markdown', '笔记', 'md笔记', 'note', 'notes', 'ノート'])

const isQueueDrawerOpen = ref(false)
const isRefreshingQueue = ref(false)
const reparsingSourceIds = ref<Set<string>>(new Set())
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
const renameTarget = ref<RenameTarget | null>(null)
const renameDraft = ref('')
const isRenaming = ref(false)

// Delete confirmation state
const showDeleteModal = ref(false)
const deleteTargets = ref<ExplorerItem[]>([])
const isDeleting = ref(false)
const isMoving = ref(false)
const isExporting = ref(false)

const isComponentMounted = ref(true)
const subjectsHydrated = ref(false)
const assetDotKey = Symbol('asset-processing-dot')
let unsubscribeAssetProjection: (() => void) | null = null
const activeExportObjectUrls = new Set<string>()

const orderedSubjects = computed(() => {
  return [...subjectStore.subjects].sort((a, b) => a.name.localeCompare(b.name, locale.value))
})

const subjectMap = computed(() => {
  const map = new Map<string, SubjectModel>()
  for (const subject of subjectStore.subjects) {
    map.set(subject.id, subject)
  }
  return map
})

const activeSources = computed(() => {
  return dedupeActiveSubjectSources(sourceStore.sources).filter(item => subjectMap.value.has(item.subjectId))
})

const activeNotes = computed(() => {
  return noteStore.notes.filter(item => !item.deletedAt && subjectMap.value.has(item.subjectId))
})

const sourceById = computed(() => {
  const map = new Map<string, SourceFileModel>()
  for (const item of activeSources.value) {
    map.set(item.id, item)
  }
  return map
})

const noteById = computed(() => {
  const map = new Map<string, NoteItemModel>()
  for (const item of activeNotes.value) {
    map.set(item.id, item)
  }
  return map
})

const totalItemCount = computed(() => activeSources.value.length + activeNotes.value.length)

const subjectSortStats = computed(() => {
  const stats = new Map<string, { fileCount: number; noteCount: number; totalCount: number; totalSizeBytes: number; latestUpdatedMs: number }>()
  for (const source of activeSources.value) {
    const prev = stats.get(source.subjectId) || { fileCount: 0, noteCount: 0, totalCount: 0, totalSizeBytes: 0, latestUpdatedMs: 0 }
    const updatedMs = Date.parse(source.updatedAt || source.createdAt || '') || 0
    stats.set(source.subjectId, {
      fileCount: prev.fileCount + 1,
      noteCount: prev.noteCount,
      totalCount: prev.totalCount + 1,
      totalSizeBytes: prev.totalSizeBytes + (source.fileSize ?? 0),
      latestUpdatedMs: Math.max(prev.latestUpdatedMs, updatedMs),
    })
  }
  for (const note of activeNotes.value) {
    const prev = stats.get(note.subjectId) || { fileCount: 0, noteCount: 0, totalCount: 0, totalSizeBytes: 0, latestUpdatedMs: 0 }
    const updatedMs = Date.parse(note.updatedAt || note.createdAt || '') || 0
    stats.set(note.subjectId, {
      fileCount: prev.fileCount,
      noteCount: prev.noteCount + 1,
      totalCount: prev.totalCount + 1,
      totalSizeBytes: prev.totalSizeBytes + estimateMarkdownBytes(note.contentMarkdown),
      latestUpdatedMs: Math.max(prev.latestUpdatedMs, updatedMs),
    })
  }
  return stats
})

const activeSortLabel = computed(() => {
  const option = SORT_OPTIONS.find(item => item.field === sortField.value)
  return option ? t(option.label) : t({ 'zh-CN': '最近修改', en: 'Last modified', ja: '更新日時' })
})

const pausedDraftIdSet = computed(() => {
  const ids = new Set<string>()
  for (const sourceId of docStore.pausedDraftSourceIds) {
    const source = sourceById.value.get(sourceId)
    if (source && source.ingestionStatus !== 'READY') {
      ids.add(sourceId)
    }
  }
  return ids
})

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
    const source = sourceById.value.get(job.sourceId)
    if (!source || source.ingestionStatus === 'READY') return false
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

const displayedItems = computed<ExplorerItem[]>(() => {
  const keyword = searchQuery.value.trim().toLowerCase()
  const nav = activeNav.value
  if (nav.kind === 'all' && !keyword) return []

  const items: ExplorerItem[] = []

  for (const source of activeSources.value) {
    if (nav.kind === 'subject' && source.subjectId !== nav.subjectId) continue
    if (keyword) {
      const subjectName = subjectMap.value.get(source.subjectId)?.name?.toLowerCase() || ''
      const matches =
        source.name.toLowerCase().includes(keyword) ||
        source.fileType.toLowerCase().includes(keyword) ||
        subjectName.includes(keyword)
      if (!matches) continue
    }
    items.push(wrapFileItem(source))
  }

  for (const note of activeNotes.value) {
    if (nav.kind === 'subject' && note.subjectId !== nav.subjectId) continue
    if (keyword) {
      const subjectName = subjectMap.value.get(note.subjectId)?.name?.toLowerCase() || ''
      const kindLabel = formatNoteKindLabel(note).toLowerCase()
      const matches =
        note.title.toLowerCase().includes(keyword) ||
        subjectName.includes(keyword) ||
        kindLabel.includes(keyword) ||
        NOTE_TYPE_KEYWORDS.has(keyword)
      if (!matches) continue
    }
    items.push(wrapNoteItem(note))
  }

  return items.sort((a, b) => compareExplorerItems(a, b, sortField.value, sortAscending.value))
})

const itemByKey = computed(() => {
  const map = new Map<string, ExplorerItem>()
  for (const source of activeSources.value) {
    const wrapped = wrapFileItem(source)
    map.set(wrapped.key, wrapped)
  }
  for (const note of activeNotes.value) {
    const wrapped = wrapNoteItem(note)
    map.set(wrapped.key, wrapped)
  }
  return map
})

const selectedItemKeySet = computed(() => new Set(selectedItemKeys.value))
const draggingItemKeySet = computed(() => new Set(draggedItemKeys.value))

const activePreviewKey = computed(() => {
  if (!previewTarget.value) return null
  return `${previewTarget.value.kind}:${previewTarget.value.id}`
})

const previewSource = computed(() => {
  if (previewTarget.value?.kind !== 'file') return null
  return sourceById.value.get(previewTarget.value.id) || null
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

const previewNote = computed(() => {
  if (previewTarget.value?.kind !== 'note') return null
  return noteById.value.get(previewTarget.value.id) || null
})

const renderedPreviewNoteHtml = computed(() => {
  if (!previewNote.value) return ''
  return renderMarkdown(previewNote.value.contentMarkdown)
})

const activeImportFile = computed(() => importQueue.value[importIndex.value] ?? null)

const registerDialogTitle = computed(() => {
  if (importQueue.value.length > 1) {
    return t(
      { 'zh-CN': '导入文件 ({current} / {total})', en: 'Import file ({current} / {total})', ja: 'ファイルを取り込む ({current} / {total})' },
      { current: importIndex.value + 1, total: importQueue.value.length },
    )
  }
  return t({ 'zh-CN': '导入文件', en: 'Import file', ja: 'ファイルを取り込む' })
})

const registerDialogSubmitText = computed(() => {
  if (importQueue.value.length > 1 && importIndex.value + 1 < importQueue.value.length) {
    return t({ 'zh-CN': '确认并继续下一个', en: 'Confirm and continue', ja: '確定して次へ' })
  }
  return t({ 'zh-CN': '确认导入', en: 'Confirm import', ja: '取り込みを確定' })
})

const emptyStateTitle = computed(() => {
  if (searchQuery.value.trim()) {
    return t({ 'zh-CN': '没有找到匹配的文件、笔记或学科', en: 'No matching files, notes, or subjects', ja: '一致するファイル・ノート・科目が見つかりません' })
  }
  if (activeNav.value.kind === 'subject') {
    return t({ 'zh-CN': '该学科下还没有文件或笔记', en: 'No files or notes in this subject yet', ja: 'この科目にはまだファイルやノートがありません' })
  }
  return t({ 'zh-CN': '资料库还是空的', en: 'Your library is empty', ja: 'ライブラリはまだ空です' })
})

const emptyStateHint = computed(() => {
  if (searchQuery.value.trim()) {
    return t({ 'zh-CN': '试试更换关键词，或清空搜索查看全部内容', en: 'Try another keyword or clear search to view everything', ja: '別のキーワードを試すか、検索をクリアしてすべて表示してください' })
  }
  return t({ 'zh-CN': '点击右上角「导入」上传资料，或在学科工作区创建 MD 笔记', en: 'Select "Import" above to upload materials, or create an MD note in a subject workspace', ja: '右上の「取り込み」から資料を追加するか、科目ワークスペースで MD ノートを作成してください' })
})

watch([activeSources, activeNotes], () => {
  const validKeys = new Set(itemByKey.value.keys())
  selectedItemKeys.value = selectedItemKeys.value.filter(key => validKeys.has(key))
  if (activePreviewKey.value && !validKeys.has(activePreviewKey.value)) {
    previewTarget.value = null
  }
  if (selectionAnchorKey.value && !validKeys.has(selectionAnchorKey.value)) {
    selectionAnchorKey.value = null
  }
})

watch(
  () => activeNav.value,
  () => {
    closeContextMenu()
    showSortMenu.value = false
    isQueueDrawerOpen.value = false
    selectedItemKeys.value = []
    selectedFolderId.value = null
    selectionAnchorKey.value = null
  },
  { deep: true, flush: 'sync' },
)

watch(
  [() => activeJobSourceIdSet.value.size, activeSources, pausedDraftIdSet, relevantProcessingJobs],
  () => {
    const hasActive = activeJobSourceIdSet.value.size > 0
      || activeSources.value.some((source) => getIngestionStateKind(source) === 'processing' && !pausedDraftIdSet.value.has(source.id))
    const hasServerActive = activeSources.value.some((source) =>
      getIngestionStateKind(source) === 'processing'
      && !pausedDraftIdSet.value.has(source.id)
      && Boolean(source.ingestionStatus)
      && source.ingestionStatus !== 'READY'
      && source.ingestionStatus !== 'FAILED')
      || relevantProcessingJobs.value.some((job) =>
        job.phase === 'UPLOADING' || job.phase === 'SERVER_VALIDATING' || job.phase === 'SERVER_INDEXING')
    docStore.setProcessingDotActive(assetDotKey, hasActive, hasServerActive)
  },
  { immediate: true },
)

watch([subjectMap, subjectsHydrated], () => {
  if (subjectsHydrated.value && activeNav.value.kind === 'subject' && !subjectMap.value.has(activeNav.value.subjectId)) {
    activeNav.value = { kind: 'all' }
  }
})

let localResetEpoch = 0

function resetTransientUiState() {
  localResetEpoch += 1
  closeContextMenu()
  showSortMenu.value = false
  isQueueDrawerOpen.value = false
  activeNav.value = { kind: 'all' }
  previewTarget.value = null
  selectedItemKeys.value = []
  selectionAnchorKey.value = null
  selectedFolderId.value = null
  draggedItemKeys.value = []
  dragOverSubjectId.value = null
  externalDragDepth.value = 0
  isExternalDragOver.value = false
  showRenameModal.value = false
  renameTarget.value = null
  showDeleteModal.value = false
  deleteTargets.value = []
  showRegisterModal.value = false
  importDefaultSubjectId.value = ''
  importQueue.value = []
  importIndex.value = 0
  isUploading.value = false
  isRenaming.value = false
  isDeleting.value = false
  isMoving.value = false
  isExporting.value = false
  isRefreshingQueue.value = false
  reparsingSourceIds.value = new Set()
  uploadProgress.value = 0
  uploadStatusText.value = ''
}

watch(
  () => authStore.loginGeneration,
  () => {
    subjectsHydrated.value = false
    resetTransientUiState()
  },
  { flush: 'sync' },
)

onMounted(async () => {
  window.addEventListener('keydown', handleWindowKeydown)
  window.addEventListener('mousedown', handleWindowPointerDown)
  window.addEventListener('resize', closeContextMenu)
  window.addEventListener('scroll', handleWindowScroll, true)
  unsubscribeAssetProjection = subscribeProjectionChange((change) => {
    if (change.origin === 'reset') {
      resetTransientUiState()
    }
  })

  const mountGeneration = authStore.loginGeneration
  const mountResetEpoch = localResetEpoch
  await Promise.allSettled([
    subjectStore.loadSubjects().then(() => {
      if (isComponentMounted.value && authStore.loginGeneration === mountGeneration && localResetEpoch === mountResetEpoch) {
        subjectsHydrated.value = true
      }
    }),
    sourceStore.loadSources(),
    noteStore.loadLocalNotes(),
    docStore.refresh(),
  ])
  if (!isComponentMounted.value || authStore.loginGeneration !== mountGeneration || localResetEpoch !== mountResetEpoch) return
})

onUnmounted(() => {
  isComponentMounted.value = false
  unsubscribeAssetProjection?.()
  unsubscribeAssetProjection = null
  docStore.setProcessingDotActive(assetDotKey, false)
  window.removeEventListener('keydown', handleWindowKeydown)
  window.removeEventListener('mousedown', handleWindowPointerDown)
  window.removeEventListener('resize', closeContextMenu)
  window.removeEventListener('scroll', handleWindowScroll, true)
})

function navigateToAll() {
  activeNav.value = { kind: 'all' }
}

function enterSubjectFolder(subjectId: string) {
  selectedFolderId.value = null
  activeNav.value = { kind: 'subject', subjectId }
}

function toggleQueueDrawer() {
  if (isQueueDrawerOpen.value) {
    isQueueDrawerOpen.value = false
    return
  }
  closeContextMenu()
  showSortMenu.value = false
  isQueueDrawerOpen.value = true
}

function closeQueueDrawer() {
  isQueueDrawerOpen.value = false
}

async function refreshQueueDrawer() {
  if (isRefreshingQueue.value) return
  const refreshGeneration = authStore.loginGeneration
  const refreshResetEpoch = localResetEpoch
  isRefreshingQueue.value = true
  try {
    await Promise.all([
      docStore.refresh().catch(() => undefined),
      sourceStore.loadSources().catch(() => undefined),
    ])
  } finally {
    if (isComponentMounted.value && authStore.loginGeneration === refreshGeneration && localResetEpoch === refreshResetEpoch) {
      isRefreshingQueue.value = false
    }
  }
}

function selectFolderTile(subjectId: string) {
  closeContextMenu()
  selectedItemKeys.value = []
  selectionAnchorKey.value = null
  selectedFolderId.value = subjectId
}

function clearSelection() {
  selectedItemKeys.value = []
  selectionAnchorKey.value = null
  selectedFolderId.value = null
}

function handleStageBackgroundClick() {
  closeContextMenu()
  clearSelection()
}

function handleItemClick(event: MouseEvent, item: ExplorerItem) {
  closeContextMenu()
  selectedFolderId.value = null

  if (event.shiftKey && selectionAnchorKey.value) {
    const visibleKeys = displayedItems.value.map(entry => entry.key)
    const startIdx = visibleKeys.indexOf(selectionAnchorKey.value)
    const endIdx = visibleKeys.indexOf(item.key)
    if (startIdx >= 0 && endIdx >= 0) {
      const [from, to] = startIdx <= endIdx ? [startIdx, endIdx] : [endIdx, startIdx]
      const range = visibleKeys.slice(from, to + 1)
      if (event.ctrlKey || event.metaKey) {
        const merged = new Set([...selectedItemKeys.value, ...range])
        selectedItemKeys.value = Array.from(merged)
      } else {
        selectedItemKeys.value = range
      }
      return
    }
  }

  if (event.ctrlKey || event.metaKey) {
    if (selectedItemKeySet.value.has(item.key)) {
      selectedItemKeys.value = selectedItemKeys.value.filter(key => key !== item.key)
    } else {
      selectedItemKeys.value = [...selectedItemKeys.value, item.key]
    }
    selectionAnchorKey.value = item.key
    return
  }

  selectedItemKeys.value = [item.key]
  selectionAnchorKey.value = item.key
}

function openItemPreview(item: ExplorerItem) {
  if (item.kind === 'note') {
    openNotePreview(item.note)
    return
  }
  openFilePreview(item.file)
}

function openFilePreview(file: SourceFileModel) {
  closeContextMenu()
  selectedFolderId.value = null
  const key = `file:${file.id}`
  selectedItemKeys.value = [key]
  selectionAnchorKey.value = key
  previewTarget.value = { kind: 'file', id: file.id }
}

function openNotePreview(note: NoteItemModel) {
  closeContextMenu()
  selectedFolderId.value = null
  const key = `note:${note.id}`
  selectedItemKeys.value = [key]
  selectionAnchorKey.value = key
  previewTarget.value = { kind: 'note', id: note.id }
}

function closePreviewDrawer() {
  previewTarget.value = null
}

function openInWorkspace(file: SourceFileModel) {
  closeContextMenu()
  void router.push({
    path: `/subject/${file.subjectId}`,
    query: { sourceId: file.id },
  })
}

function openNoteInWorkspace(note: NoteItemModel) {
  closeContextMenu()
  void router.push({
    path: `/subject/${note.subjectId}`,
    query: { noteId: note.id },
  })
}

// Internal HTML5 drag-to-move
function handleItemDragStart(event: DragEvent, item: ExplorerItem) {
  closeContextMenu()
  if (item.kind === 'note' && item.note.noteKind !== 'STANDALONE') return
  const targets = selectedItemKeySet.value.has(item.key)
    ? [...selectedItemKeys.value]
    : [item.key]
  if (!selectedItemKeySet.value.has(item.key)) {
    selectedItemKeys.value = [item.key]
    selectionAnchorKey.value = item.key
  }
  draggedItemKeys.value = targets
  if (event.dataTransfer) {
    event.dataTransfer.effectAllowed = 'move'
    event.dataTransfer.setData('application/x-auralis-explorer-keys', JSON.stringify(targets))
  }
}

function handleItemDragEnd() {
  draggedItemKeys.value = []
  dragOverSubjectId.value = null
}

function handleSubjectDragOver(event: DragEvent, subjectId: string) {
  if (draggedItemKeys.value.length > 0) {
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
    dragOverSubjectId.value = subjectId
    return
  }
  if (isExternalFileTransfer(event)) {
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
    dragOverSubjectId.value = subjectId
  }
}

function handleSubjectDragLeave(subjectId: string) {
  if (dragOverSubjectId.value === subjectId) {
    dragOverSubjectId.value = null
  }
}

async function handleDropOnSubject(event: DragEvent, targetSubjectId: string) {
  dragOverSubjectId.value = null
  const droppedExternalFiles = event.dataTransfer?.files ? Array.from(event.dataTransfer.files) : []
  if (draggedItemKeys.value.length === 0 && droppedExternalFiles.length > 0) {
    externalDragDepth.value = 0
    isExternalDragOver.value = false
    if (isUploading.value) return
    await enqueueImportFiles(droppedExternalFiles, targetSubjectId)
    return
  }

  const keysToMove = [...draggedItemKeys.value]
  draggedItemKeys.value = []
  if (!keysToMove.length || isMoving.value) return
  await moveItemsToSubject(keysToMove, targetSubjectId)
}

// External OS file drop onto Asset stage
function isExternalFileTransfer(event: DragEvent): boolean {
  if (draggedItemKeys.value.length > 0 || isUploading.value) return false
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
  if (draggedItemKeys.value.length > 0 || isUploading.value) return
  const files = event.dataTransfer?.files ? Array.from(event.dataTransfer.files) : []
  if (!files.length) return
  await enqueueImportFiles(files)
}

// Import flow (direct modal + 1 / N sequential queue)
function openImportDialog(preferredSubjectId?: string) {
  if (isUploading.value) return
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
  if (isUploading.value) return
  await enqueueImportFiles(payload.files, payload.subjectId || undefined)
}

function selectSortField(field: SortField) {
  sortField.value = field
  showSortMenu.value = false
}

async function enqueueImportFiles(rawFiles: File[], preferredSubjectId?: string) {
  if (isUploading.value) return
  const enqueueGeneration = authStore.loginGeneration
  const enqueueResetEpoch = localResetEpoch
  const validFiles: File[] = []
  const rejectedReasons: string[] = []

  for (const file of rawFiles) {
    try {
      validateUploadFile(file)
      validFiles.push(file)
    } catch (error) {
      rejectedReasons.push(`${file.name}: ${extractErrorMessage(error, t({ 'zh-CN': '不支持该文件格式', en: 'Unsupported file format', ja: '未対応のファイル形式です' }))}`)
    }
  }

  if (rejectedReasons.length > 0) {
    ElNotification({
      title: validFiles.length > 0
        ? t({ 'zh-CN': '部分文件已跳过', en: 'Some files skipped', ja: '一部のファイルをスキップしました' })
        : t({ 'zh-CN': '文件无法导入', en: 'Cannot import file', ja: 'ファイルを取り込めません' }),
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
  if (!isComponentMounted.value || isUploading.value || authStore.loginGeneration !== enqueueGeneration || localResetEpoch !== enqueueResetEpoch) return
  showRegisterModal.value = true
}

async function handleRegisterSubmit(payload: RegisterSubmitPayload) {
  const createdTitle = payload.name.replace(/^[\u0000-\u0020\s]+|[\u0000-\u0020\s]+$/g, '')
  if (!payload.file || !payload.subjectId || !createdTitle || payload.name.includes('\0')
    || createdTitle.length > 240 || isUploading.value) return

  const submitGeneration = authStore.loginGeneration
  const submitResetEpoch = localResetEpoch
  const submitUserId = authStore.user?.id
  const submitDeviceId = authStore.serverDeviceId
  const isCurrentSubmitScope = () => isComponentMounted.value
    && authStore.loginGeneration === submitGeneration
    && localResetEpoch === submitResetEpoch
  const cleanupOrphan = async (assetId: string | null) => {
    if (!assetId) return
    const scope = submitUserId && submitDeviceId ? { userId: submitUserId, serverDeviceId: submitDeviceId } : undefined
    await assetStore.cleanupUnreferencedAsset?.(assetId, scope).catch(() => undefined)
  }
  let uploadedAssetId: string | null = null
  isUploading.value = true
  uploadProgress.value = 0
  uploadStatusText.value = t({ 'zh-CN': '正在准备文件...', en: 'Preparing file…', ja: 'ファイルを準備中…' })

  try {
    validateUploadFile(payload.file)
    const asset = await assetStore.upload(payload.file, (percent, stage) => {
      if (!isCurrentSubmitScope()) return
      uploadProgress.value = percent
      if (stage) uploadStatusText.value = stage
    })
    uploadedAssetId = asset.id

    if (!isCurrentSubmitScope()) {
      void cleanupOrphan(uploadedAssetId)
      return
    }

    uploadStatusText.value = t({ 'zh-CN': '正在保存资料记录...', en: 'Saving material record…', ja: '資料レコードを保存中…' })
    let createdId: string
    try {
      createdId = await sourceStore.createFileSource(
        payload.subjectId,
        createdTitle,
        asset.id,
        '[]',
        asset.sizeBytes,
      )
    } catch (error) {
      await cleanupOrphan(uploadedAssetId)
      throw error
    }

    if (!isCurrentSubmitScope()) return

    const hasNext = importIndex.value + 1 < importQueue.value.length
    showRegisterModal.value = false
    uploadProgress.value = 0
    uploadStatusText.value = ''
    const createdKey = `file:${createdId}`
    selectedItemKeys.value = [createdKey]
    selectionAnchorKey.value = createdKey

    void docStore.refresh()

    if (hasNext) {
      importDefaultSubjectId.value = payload.subjectId
      await nextTick()
      if (!isCurrentSubmitScope()) return
      importIndex.value += 1
      showRegisterModal.value = true
      return
    }

    importQueue.value = []
    importIndex.value = 0
    ElNotification({
      title: t({ 'zh-CN': '导入完成', en: 'Import complete', ja: '取り込み完了' }),
      message: t({ 'zh-CN': '{name} 已加入资料库并排队解析', en: '{name} added to library and queued for processing', ja: '{name} をライブラリに追加し、解析キューに登録しました' }, { name: createdTitle }),
      type: 'success',
    })
  } catch (err: any) {
    if (!isCurrentSubmitScope()) return
    uploadProgress.value = 0
    uploadStatusText.value = ''
    ElNotification({
      title: t({ 'zh-CN': '导入失败', en: 'Import failed', ja: '取り込みに失敗しました' }),
      message: extractErrorMessage(err, t({ 'zh-CN': '文件导入失败，请稍后重试', en: 'File import failed. Please try again later.', ja: 'ファイルの取り込みに失敗しました。後でもう一度お試しください' })),
      type: 'error',
    })
  } finally {
    if (isCurrentSubmitScope()) {
      isUploading.value = false
    }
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
async function openItemContextMenu(event: MouseEvent, item: ExplorerItem) {
  if (!selectedItemKeySet.value.has(item.key)) {
    selectedItemKeys.value = [item.key]
    selectionAnchorKey.value = item.key
  }
  selectedFolderId.value = null
  showMoveSubmenu.value = false

  const selectedItems = displayedItems.value.filter(entry => selectedItemKeySet.value.has(entry.key))
  if (selectedItems.length > 1) {
    contextMenu.value = { kind: 'batch', x: event.clientX, y: event.clientY, items: selectedItems }
  } else if (item.kind === 'note') {
    contextMenu.value = { kind: 'note', x: event.clientX, y: event.clientY, note: item.note }
  } else {
    contextMenu.value = { kind: 'file', x: event.clientX, y: event.clientY, file: item.file }
  }

  await clampContextMenuPosition(event.clientX, event.clientY)
}

async function openFolderContextMenu(event: MouseEvent, subject: SubjectModel) {
  selectedFolderId.value = subject.id
  selectedItemKeys.value = []
  selectionAnchorKey.value = null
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

function getMovableItems(items: ExplorerItem[]): ExplorerItem[] {
  return items.filter(item => item.kind === 'file' || item.note.noteKind === 'STANDALONE')
}

function getMoveTargetsForItems(items: ExplorerItem[]): SubjectModel[] {
  const uniqueSubjectIds = new Set(items.map(item => item.subjectId))
  if (uniqueSubjectIds.size === 1) {
    const currentId = items[0].subjectId
    return orderedSubjects.value.filter(subject => subject.id !== currentId)
  }
  return orderedSubjects.value
}

function runCtxPreview(file: SourceFileModel) {
  openFilePreview(file)
}

function runCtxPreviewNote(note: NoteItemModel) {
  openNotePreview(note)
}

function runCtxOpenWorkspace(file: SourceFileModel) {
  openInWorkspace(file)
}

function runCtxOpenNoteWorkspace(note: NoteItemModel) {
  openNoteInWorkspace(note)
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
  window.setTimeout(() => {
    if (activeExportObjectUrls.delete(downloadUrl)) {
      URL.revokeObjectURL(downloadUrl)
    }
  }, 60_000)
}

async function runCtxExportItems(items: ExplorerItem[]) {
  closeContextMenu()
  if (isExporting.value || !items.length) return
  const exportGeneration = authStore.loginGeneration
  const exportResetEpoch = localResetEpoch
  const isExportScopeStale = () => !isComponentMounted.value
    || authStore.loginGeneration !== exportGeneration
    || localResetEpoch !== exportResetEpoch
  isExporting.value = true
  let exported = 0
  const failedNames: string[] = []

  try {
    for (const item of items) {
      if (isExportScopeStale()) return

      if (item.kind === 'note') {
        const mdBlob = new Blob([item.note.contentMarkdown ?? ''], { type: 'text/markdown;charset=utf-8' })
        triggerBlobDownload(mdBlob, buildNoteExportFilename(item.note))
        exported += 1
        continue
      }

      const source = item.file
      if (!source.assetId) {
        failedNames.push(source.name)
        continue
      }

      try {
        const resolved = await assetStore.resolveSourceInput(source.assetId, {
          allowCloudFallbackOnCorruption: true,
        })
        if (isExportScopeStale()) {
          resolved.cleanup()
          return
        }
        try {
          triggerBlobDownload(resolved.file, buildDownloadFilename(source, resolved.file.name))
          exported += 1
        } finally {
          resolved.cleanup()
        }
      } catch {
        if (isExportScopeStale()) return
        failedNames.push(source.name)
      }
    }

    if (isExportScopeStale()) return

    if (failedNames.length > 0) {
      ElNotification({
        title: exported > 0
          ? t({ 'zh-CN': '部分项目导出失败', en: 'Some items failed to export', ja: '一部の項目の書き出しに失敗しました' })
          : t({ 'zh-CN': '导出失败', en: 'Export failed', ja: '書き出しに失敗しました' }),
        message: t({ 'zh-CN': '未找到「{name}」的本地或云端原文件', en: 'Could not find local or cloud source file for "{name}"', ja: '「{name}」のローカルまたはクラウドの元ファイルが見つかりません' }, { name: failedNames[0] }),
        type: 'warning',
      })
    } else if (exported > 1) {
      ElNotification({
        title: t({ 'zh-CN': '批量导出已开始', en: 'Batch export started', ja: '一括書き出しを開始しました' }),
        message: t({ 'zh-CN': '已触发 {count} 个项目保存', en: 'Started saving {count} items', ja: '{count} 件の保存を開始しました' }, { count: exported }),
        type: 'success',
      })
    }
  } finally {
    if (!isExportScopeStale()) {
      isExporting.value = false
    }
  }
}

async function runCtxMoveItems(keys: string[], targetSubjectId: string) {
  closeContextMenu()
  if (isMoving.value) return
  await moveItemsToSubject(keys, targetSubjectId)
}

async function moveItemsToSubject(keys: string[], targetSubjectId: string) {
  if (isMoving.value) return
  const targetSubject = subjectMap.value.get(targetSubjectId)
  if (!targetSubject) return

  let movedFiles = 0
  let movedNotes = 0
  let skippedLockedNotes = 0
  const fileCandidates: SourceFileModel[] = []
  const noteCandidates: NoteItemModel[] = []

  for (const key of keys) {
    const item = itemByKey.value.get(key)
    if (!item || item.subjectId === targetSubjectId) continue
    if (item.kind === 'file') {
      fileCandidates.push(item.file)
    } else if (item.note.noteKind === 'STANDALONE') {
      noteCandidates.push(item.note)
    } else {
      skippedLockedNotes += 1
    }
  }

  if (fileCandidates.length === 0 && noteCandidates.length === 0) {
    if (skippedLockedNotes > 0) {
      ElNotification({
        title: t({ 'zh-CN': 'AI 笔记不可跨学科移动', en: 'AI notes cannot move across subjects', ja: 'AI ノートは別の科目へ移動できません' }),
        message: t({ 'zh-CN': '学科总览和文档伴读笔记固定归属原学科范围', en: 'Subject overview and file companion notes belong to their original subject', ja: '科目サマリーと資料コンパニオンノートは元の科目に固定されています' }),
        type: 'info',
      })
    }
    return
  }

  const opGeneration = authStore.loginGeneration
  const moveResetEpoch = localResetEpoch
  const isCurrentMoveScope = () => isComponentMounted.value
    && authStore.loginGeneration === opGeneration
    && localResetEpoch === moveResetEpoch
  isMoving.value = true
  try {
    for (const file of fileCandidates) {
      if (!isCurrentMoveScope()) return
      await sourceStore.updateSourceFile(file.id, { subjectId: targetSubjectId })
      movedFiles += 1
    }
    for (const note of noteCandidates) {
      if (!isCurrentMoveScope()) return
      await noteStore.updateNote(note.id, { subjectId: targetSubjectId })
      movedNotes += 1
    }
    if (!isCurrentMoveScope()) return
    const totalMoved = movedFiles + movedNotes
    const skippedNotice = skippedLockedNotes > 0
      ? t({ 'zh-CN': '（{count} 篇 AI 笔记已保留在原学科）', en: ' ({count} AI notes kept in original subject)', ja: '（{count} 件の AI ノートは元の科目に残りました）' }, { count: skippedLockedNotes })
      : ''
    ElNotification({
      title: t({ 'zh-CN': '已移动学科', en: 'Moved to subject', ja: '科目へ移動しました' }),
      message: t({ 'zh-CN': '已将 {count} 个项目移至「{subject}」{notice}', en: 'Moved {count} items to "{subject}"{notice}', ja: '{count} 件を「{subject}」へ移動しました{notice}' }, { count: totalMoved, subject: targetSubject.name, notice: skippedNotice }),
      type: 'success',
    })
  } catch (error) {
    if (!isCurrentMoveScope()) return
    ElNotification({
      title: t({ 'zh-CN': '移动失败', en: 'Move failed', ja: '移動に失敗しました' }),
      message: extractErrorMessage(error, t({ 'zh-CN': '更新所属学科失败，请稍后重试', en: 'Failed to update subject. Please try again later.', ja: '科目の更新に失敗しました。後でもう一度お試しください' })),
      type: 'error',
    })
  } finally {
    if (isCurrentMoveScope()) {
      isMoving.value = false
    }
  }
}

async function runCtxRename(target: { kind: 'file' | 'note'; id: string; title: string }) {
  closeContextMenu()
  renameTarget.value = { kind: target.kind, id: target.id }
  renameDraft.value = target.title
  showRenameModal.value = true
  await nextTick()
  renameInputRef.value?.focus()
  renameInputRef.value?.select()
}

async function submitRename() {
  const target = renameTarget.value
  const nextTitle = renameDraft.value.trim()
  if (!target || !nextTitle || isRenaming.value) return

  const renameGeneration = authStore.loginGeneration
  const renameResetEpoch = localResetEpoch
  const isCurrentRenameScope = () => isComponentMounted.value
    && authStore.loginGeneration === renameGeneration
    && localResetEpoch === renameResetEpoch
  isRenaming.value = true
  try {
    if (target.kind === 'file') {
      const current = sourceById.value.get(target.id)
      if (!current || current.name === nextTitle) {
        if (isCurrentRenameScope()) showRenameModal.value = false
        return
      }
      await sourceStore.updateSourceFile(target.id, { title: renameDraft.value })
    } else {
      const currentNote = noteById.value.get(target.id)
      if (!currentNote || currentNote.title === nextTitle) {
        if (isCurrentRenameScope()) showRenameModal.value = false
        return
      }
      await noteStore.updateNote(target.id, { title: nextTitle })
    }
    if (!isCurrentRenameScope()) return
    showRenameModal.value = false
    renameTarget.value = null
  } catch (error) {
    if (!isCurrentRenameScope()) return
    ElNotification({
      title: t({ 'zh-CN': '重命名失败', en: 'Rename failed', ja: '名前の変更に失敗しました' }),
      message: extractErrorMessage(error, t({ 'zh-CN': '无法保存名称，请稍后重试', en: 'Failed to save name. Please try again later.', ja: '名前を保存できませんでした。後でもう一度お試しください' })),
      type: 'error',
    })
  } finally {
    if (isCurrentRenameScope()) {
      isRenaming.value = false
    }
  }
}

function canReparseFile(file: SourceFileModel): boolean {
  return file.ingestionStatus !== 'READY'
    || pausedDraftIdSet.value.has(file.id)
    || relevantProcessingJobs.value.some((job) => job.sourceId === file.id && job.phase !== 'READY')
}

async function runCtxReparse(file: SourceFileModel) {
  closeContextMenu()
  if (!file || !canReparseFile(file) || reparsingSourceIds.value.has(file.id)) return
  const reparseGeneration = authStore.loginGeneration
  const reparseResetEpoch = localResetEpoch
  const isCurrentReparseScope = () => isComponentMounted.value
    && authStore.loginGeneration === reparseGeneration
    && localResetEpoch === reparseResetEpoch
  reparsingSourceIds.value = new Set(reparsingSourceIds.value).add(file.id)
  try {
    let scheduleResult: unknown
    if (pausedDraftIdSet.value.has(file.id)) {
      scheduleResult = await docStore.resumePausedDraft(file.id)
    } else {
      const localJob = relevantProcessingJobs.value.find((job) => job.sourceId === file.id)
      if (localJob && (localJob.phase === 'FAILED_LOCAL' || localJob.phase === 'FAILED_SERVER' || localJob.phase === 'PAUSED_NETWORK')) {
        scheduleResult = await docStore.retry(localJob.jobId)
      } else if (file.ingestionStatus === 'AWAITING_CLIENT') {
        scheduleResult = await sourceStore.resumeDocumentProcessing(file.id)
      } else {
        await sourceStore.retrySourceProcessing(file.id)
      }
    }
    if (!isCurrentReparseScope()) return
    await docStore.refresh().catch(() => undefined)
    if (!isCurrentReparseScope()) return
    const status = scheduleResult && typeof scheduleResult === 'object'
      ? (scheduleResult as { status?: unknown }).status
      : undefined
    if (status === 'PAUSED_NETWORK') {
      ElNotification({
        title: t({ 'zh-CN': '网络暂不可用', en: 'Network unavailable', ja: 'ネットワークを利用できません' }),
        message: t({ 'zh-CN': '{name} 需联网后继续解析', en: '{name} needs an active network connection to continue', ja: '{name} の解析を続行するにはネットワーク接続が必要です' }, { name: file.name }),
        type: 'warning',
      })
      return
    }
    if (status === 'FAILED_LOCAL' || status === 'FAILED_SERVER') {
      ElNotification({
        title: t({ 'zh-CN': '重新解析失败', en: 'Reprocess failed', ja: '再解析に失敗しました' }),
        message: t({ 'zh-CN': '{name} 解析未能重新启动，请稍后重试', en: 'Could not restart processing for {name}. Please try again later.', ja: '{name} の解析を再開できませんでした。後でもう一度お試しください' }, { name: file.name }),
        type: 'error',
      })
      return
    }
    if (status === 'SKIPPED') {
      ElNotification({
        title: t({ 'zh-CN': '当前无需重新解析', en: 'Reprocessing not needed', ja: '現在再解析は不要です' }),
        message: t({ 'zh-CN': '{name} 当前状态无法重新加入解析', en: '{name} cannot be queued again in its current state', ja: '{name} は現在の状態では再解析キューに追加できません' }, { name: file.name }),
        type: 'warning',
      })
      return
    }
    ElNotification({
      title: t({ 'zh-CN': '已重新加入解析', en: 'Re-queued for processing', ja: '再解析キューに追加しました' }),
      message: t({ 'zh-CN': '{name} 正在等待解析处理', en: '{name} is waiting to be processed', ja: '{name} は解析処理を待機しています' }, { name: file.name }),
      type: 'success',
    })
  } catch (error) {
    if (!isCurrentReparseScope()) return
    ElNotification({
      title: t({ 'zh-CN': '重新解析失败', en: 'Reprocess failed', ja: '再解析に失敗しました' }),
      message: extractErrorMessage(error, t({ 'zh-CN': '无法触发重新解析，请稍后重试', en: 'Could not start reprocessing. Please try again later.', ja: '再解析を開始できませんでした。後でもう一度お試しください' })),
      type: 'error',
    })
  } finally {
    if (isCurrentReparseScope()) {
      const next = new Set(reparsingSourceIds.value)
      next.delete(file.id)
      reparsingSourceIds.value = next
    }
  }
}

function runCtxRequestDelete(items: ExplorerItem[]) {
  closeContextMenu()
  if (!items.length) return
  deleteTargets.value = [...items]
  showDeleteModal.value = true
}

async function confirmDeleteItems() {
  if (!deleteTargets.value.length || isDeleting.value) return
  const deleteGeneration = authStore.loginGeneration
  const deleteResetEpoch = localResetEpoch
  const isCurrentDeleteScope = () => isComponentMounted.value
    && authStore.loginGeneration === deleteGeneration
    && localResetEpoch === deleteResetEpoch
  const targets = [...deleteTargets.value]
  isDeleting.value = true
  let hadFileDeletion = false
  const deletedKeys = new Set<string>()
  const pruneDeletedItems = () => {
    if (deletedKeys.size === 0) return
    deleteTargets.value = deleteTargets.value.filter(item => !deletedKeys.has(item.key))
    selectedItemKeys.value = selectedItemKeys.value.filter(key => !deletedKeys.has(key))
    if (selectionAnchorKey.value && deletedKeys.has(selectionAnchorKey.value)) {
      selectionAnchorKey.value = selectedItemKeys.value[0] ?? null
    }
    if (previewTarget.value && deletedKeys.has(`${previewTarget.value.kind}:${previewTarget.value.id}`)) {
      previewTarget.value = null
    }
  }
  try {
    for (const item of targets) {
      if (!isCurrentDeleteScope()) return
      if (item.kind === 'file') {
        await sourceStore.deleteSourceFile(item.id)
        hadFileDeletion = true
      } else {
        await noteStore.deleteNote(item.id)
      }
      deletedKeys.add(item.key)
    }
    if (!isCurrentDeleteScope()) return
    showDeleteModal.value = false
    deleteTargets.value = []
    pruneDeletedItems()
    if (hadFileDeletion) void docStore.refresh()
    ElNotification({
      title: targets.length > 1
        ? t({ 'zh-CN': '批量删除成功', en: 'Deleted selected items', ja: '一括削除が完了しました' })
        : t({ 'zh-CN': '已删除', en: 'Deleted', ja: '削除しました' }),
      message: targets.length > 1
        ? t({ 'zh-CN': '已移除 {count} 个项目', en: 'Removed {count} items', ja: '{count} 件の項目を削除しました' }, { count: targets.length })
        : t({ 'zh-CN': '已删除 {name}', en: 'Deleted {name}', ja: '{name} を削除しました' }, { name: targets[0].title }),
      type: 'success',
    })
  } catch (error) {
    if (!isCurrentDeleteScope()) return
    pruneDeletedItems()
    if (hadFileDeletion) void docStore.refresh()
    ElNotification({
      title: t({ 'zh-CN': '删除失败', en: 'Delete failed', ja: '削除に失敗しました' }),
      message: extractErrorMessage(error, t({ 'zh-CN': '删除项目时出错，请稍后重试', en: 'Failed to delete items. Please try again later.', ja: '項目の削除中にエラーが発生しました。後でもう一度お試しください' })),
      type: 'error',
    })
  } finally {
    if (isCurrentDeleteScope()) {
      isDeleting.value = false
    }
  }
}

// Global keyboard & pointer handlers
function handleWindowPointerDown(event: MouseEvent) {
  const target = event.target as Node | null
  if (showSortMenu.value && !(sortDropdownRef.value && target && sortDropdownRef.value.contains(target))) {
    showSortMenu.value = false
  }
  if (
    isQueueDrawerOpen.value &&
    !(queueDrawerRef.value && target && queueDrawerRef.value.contains(target)) &&
    !(queueTriggerRef.value && target && queueTriggerRef.value.contains(target))
  ) {
    isQueueDrawerOpen.value = false
  }
  if (!contextMenu.value) return
  if (contextMenuRef.value && target && contextMenuRef.value.contains(target)) return
  closeContextMenu()
}

function handleWindowKeydown(event: KeyboardEvent) {
  if (event.key === 'Escape') {
    if (hasOpenModals() || hasVisibleExternalOverlay()) return
    if (showSortMenu.value) {
      showSortMenu.value = false
      return
    }
    if (contextMenu.value) {
      closeContextMenu()
      return
    }
    if (isQueueDrawerOpen.value) {
      closeQueueDrawer()
      return
    }
    if (previewTarget.value) {
      closePreviewDrawer()
      return
    }
    clearSelection()
    return
  }

  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'a') {
    if (showRegisterModal.value || showRenameModal.value || showDeleteModal.value || hasOpenModals() || hasVisibleExternalOverlay()) return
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
    selectedItemKeys.value = displayedItems.value.map(item => item.key)
    selectionAnchorKey.value = displayedItems.value[0]?.key ?? null
  }
}

// Formatting & classification helpers
function getIngestionStateKind(file: SourceFileModel): 'processing' | 'failed' | null {
  if (file.ingestionStatus === 'FAILED' || failedJobSourceIdSet.value.has(file.id)) return 'failed'
  if (activeJobSourceIdSet.value.has(file.id)) return 'processing'
  if (file.ingestionStatus !== 'READY' && (
    pausedDraftIdSet.value.has(file.id) ||
    Boolean(docStore.localOcrProgressBySource[file.id]) ||
    (file.type === 'FILE' && Boolean(file.ingestionStatus))
  )) {
    return 'processing'
  }
  return null
}

function getIngestionTooltip(file: SourceFileModel): string {
  const status = file.ingestionStatus
  if (status === 'FAILED' || failedJobSourceIdSet.value.has(file.id)) {
    return t({ 'zh-CN': '文档解析失败，右键可重试', en: 'Document processing failed. Right-click to retry.', ja: 'ドキュメント解析に失敗しました。右クリックで再試行できます' })
  }
  if (pausedDraftIdSet.value.has(file.id)) {
    return t({ 'zh-CN': '解析暂停中，可在队列或右键继续', en: 'Processing paused. Resume in the queue or right-click menu.', ja: '解析が一時停止中です。キューまたは右クリックから続行できます' })
  }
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
    const cmp = a.name.localeCompare(b.name, locale.value)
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
  const countDiff = (statsA?.totalCount ?? 0) - (statsB?.totalCount ?? 0)
  if (countDiff !== 0) return ascending ? countDiff : -countDiff
  return a.name.localeCompare(b.name, locale.value)
}

function wrapFileItem(file: SourceFileModel): ExplorerItem {
  return {
    kind: 'file',
    key: `file:${file.id}`,
    id: file.id,
    subjectId: file.subjectId,
    title: file.name,
    updatedAt: file.updatedAt,
    createdAt: file.createdAt,
    byteSize: file.fileSize ?? 0,
    file,
  }
}

function wrapNoteItem(note: NoteItemModel): ExplorerItem {
  return {
    kind: 'note',
    key: `note:${note.id}`,
    id: note.id,
    subjectId: note.subjectId,
    title: note.title,
    updatedAt: note.updatedAt,
    createdAt: note.createdAt,
    byteSize: estimateMarkdownBytes(note.contentMarkdown),
    note,
  }
}

function estimateMarkdownBytes(markdown: string | undefined): number {
  return new TextEncoder().encode(markdown || '').length
}

function formatNoteKindLabel(note: NoteItemModel): string {
  if (note.noteKind === 'SUBJECT_AI') return t({ 'zh-CN': '学科总览', en: 'Subject overview', ja: '科目サマリー' })
  if (note.noteKind === 'FILE_AI') return t({ 'zh-CN': '文档笔记', en: 'File note', ja: '資料ノート' })
  return t({ 'zh-CN': 'MD 笔记', en: 'MD note', ja: 'MD ノート' })
}

function formatFolderMeta(subjectId: string): string {
  const stats = subjectSortStats.value.get(subjectId)
  if (!stats || stats.totalCount === 0) return t({ 'zh-CN': '0 项', en: '0 items', ja: '0 件' })
  if (stats.fileCount > 0 && stats.noteCount > 0) {
    return t(
      { 'zh-CN': '{files} 个文件 · {notes} 篇笔记', en: '{files} files · {notes} notes', ja: '{files} ファイル · {notes} ノート' },
      { files: stats.fileCount, notes: stats.noteCount },
    )
  }
  if (stats.noteCount > 0) {
    return t({ 'zh-CN': '{notes} 篇笔记', en: '{notes} notes', ja: '{notes} ノート' }, { notes: stats.noteCount })
  }
  return t({ 'zh-CN': '{files} 个文件', en: '{files} files', ja: '{files} ファイル' }, { files: stats.fileCount })
}

function compareExplorerItems(a: ExplorerItem, b: ExplorerItem, field: SortField, ascending: boolean): number {
  let result = 0
  if (field === 'name') {
    result = a.title.localeCompare(b.title, locale.value)
  } else if (field === 'size') {
    result = a.byteSize - b.byteSize
  } else {
    const timeA = Date.parse(a.updatedAt || a.createdAt || '') || 0
    const timeB = Date.parse(b.updatedAt || b.createdAt || '') || 0
    result = timeA - timeB
  }
  return ascending ? result : -result
}

function formatExplorerItemMeta(item: ExplorerItem): string {
  const sizeOrDate = item.byteSize > 0 ? formatByteSize(item.byteSize) : formatShortDate(item.updatedAt)
  if (activeNav.value.kind === 'all') {
    const subjectName = subjectMap.value.get(item.subjectId)?.name
    if (subjectName) {
      return item.kind === 'note'
        ? `${subjectName} · ${formatNoteKindLabel(item.note)}`
        : `${subjectName} · ${sizeOrDate}`
    }
  }
  if (item.kind === 'note') {
    return `${formatNoteKindLabel(item.note)} · ${sizeOrDate}`
  }
  return `${formatExtBadge(item.file)} · ${sizeOrDate}`
}

function buildNoteExportFilename(note: NoteItemModel): string {
  const sanitized = (note.title.trim() || t({ 'zh-CN': '未命名笔记', en: 'Untitled note', ja: '無題のノート' })).replace(/[\\/:*?"<>|]/g, '_')
  return /\.md$/i.test(sanitized) ? sanitized : `${sanitized}.md`
}

function formatByteSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${kb.toFixed(0)} KB`
  return `${(kb / 1024).toFixed(1)} MB`
}

function formatShortDate(iso: string | undefined): string {
  const justNow = t({ 'zh-CN': '刚刚', en: 'Just now', ja: 'たった今' })
  if (!iso) return justNow
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return justNow
  return `${date.getMonth() + 1}/${date.getDate()}`
}

function buildDownloadFilename(source: SourceFileModel, resolvedFilename: string): string {
  const rawName = (source.name.trim() || resolvedFilename || 'document').replace(/[\\/:*?"<>|]/g, '_')
  if (getFileExtension(rawName)) return rawName
  const fallbackExt = (getFileExtension(resolvedFilename) || source.fileType.trim().toLowerCase()).replace(/[^a-z0-9]/g, '')
  return fallbackExt ? `${rawName}.${fallbackExt}` : rawName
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

.queue-entry-trailing {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.queue-chevron {
  color: var(--asset-text-muted);
  transform: rotate(180deg);
  transition: transform 0.18s ease, color 0.15s ease;
}

.queue-chevron.is-open {
  transform: rotate(0deg);
  color: var(--asset-accent);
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

.grid-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 20px 24px 36px;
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

.note-preview-panel {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-height: 0;
  background: var(--asset-surface);
}

.note-preview-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--asset-border);
  flex: none;
}

.note-preview-title-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.note-kind-chip {
  flex: none;
  padding: 2px 7px;
  border-radius: 6px;
  background: var(--asset-accent-soft);
  color: var(--asset-accent);
  font-size: 11px;
  font-weight: 600;
}

.note-preview-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: var(--asset-text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.note-preview-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
}

.note-preview-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 20px 24px 28px;
  background: #FAF9F6;
  user-select: text;
}

html.dark .note-preview-body {
  background: #1C1C1A;
}

.note-markdown-body {
  font-size: 13.5px;
  line-height: 1.75;
  color: var(--asset-text);
}

.note-markdown-body :deep(h1),
.note-markdown-body :deep(h2),
.note-markdown-body :deep(h3),
.note-markdown-body :deep(h4) {
  color: var(--asset-text);
  margin: 1.15em 0 0.45em;
  line-height: 1.35;
}

.note-markdown-body :deep(h1:first-child),
.note-markdown-body :deep(h2:first-child),
.note-markdown-body :deep(p:first-child) {
  margin-top: 0;
}

.note-markdown-body :deep(p),
.note-markdown-body :deep(ul),
.note-markdown-body :deep(ol) {
  margin: 0.6em 0;
}

.note-markdown-body :deep(ul),
.note-markdown-body :deep(ol) {
  padding-left: 20px;
}

.note-markdown-body :deep(blockquote) {
  margin: 0.8em 0;
  padding: 6px 12px;
  border-left: 3px solid var(--asset-accent);
  background: var(--asset-accent-soft);
  border-radius: 0 8px 8px 0;
  color: var(--asset-text-muted);
}

.note-markdown-body :deep(pre) {
  padding: 12px 14px;
  border-radius: 10px;
  overflow-x: auto;
  background: rgba(17, 17, 15, 0.05);
}

html.dark .note-markdown-body :deep(pre) {
  background: rgba(255, 255, 255, 0.06);
}

.note-markdown-body :deep(code) {
  font-size: 0.9em;
}

.note-preview-empty {
  padding: 40px 12px;
  text-align: center;
  color: var(--asset-text-muted);
  font-size: 13px;
}

/* Bottom-left Slide-Up Processing Queue Drawer */
.queue-floating-drawer {
  position: absolute;
  left: 10px;
  bottom: 62px;
  z-index: 40;
  width: 400px;
  max-width: calc(100% - 20px);
  max-height: min(460px, calc(100% - 76px));
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: 14px;
  background: var(--asset-surface);
  border: 1px solid rgba(17, 17, 15, 0.1);
  box-shadow: 0 14px 36px rgba(17, 17, 15, 0.14);
}

html.dark .queue-floating-drawer {
  border-color: rgba(255, 255, 255, 0.12);
  box-shadow: 0 16px 40px rgba(0, 0, 0, 0.45);
}

.queue-drawer-head {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 11px 14px;
  border-bottom: 1px solid var(--asset-border);
}

.queue-drawer-title-group {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  color: var(--asset-text);
}

.queue-drawer-title {
  font-size: 13px;
  font-weight: 600;
}

.queue-drawer-actions {
  display: flex;
  align-items: center;
  gap: 6px;
  flex-shrink: 0;
}

.queue-drawer-icon-btn {
  width: 26px;
  height: 26px;
  border-radius: 7px;
  border: 1px solid var(--asset-border);
  background: transparent;
  color: var(--asset-text-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: background-color 0.14s ease, color 0.14s ease, opacity 0.14s ease;
}

.queue-drawer-icon-btn:hover:not(:disabled) {
  background: var(--asset-hover);
  color: var(--asset-text);
}

.queue-drawer-icon-btn:disabled {
  opacity: 0.45;
  cursor: default;
}

.queue-drawer-icon-btn .is-spinning {
  animation: queue-spin 0.85s linear infinite;
}

@keyframes queue-spin {
  to {
    transform: rotate(360deg);
  }
}

.queue-drawer-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}

.queue-drawer-body :deep(.processing-center),
html.dark .queue-drawer-body :deep(.processing-center) {
  padding: 12px 14px 14px;
  border: none;
  border-radius: 0;
  background: transparent;
  box-shadow: none;
}

.queue-drawer-slide-enter-active,
.queue-drawer-slide-leave-active {
  transition: transform 0.2s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.18s ease;
}

.queue-drawer-slide-enter-from,
.queue-drawer-slide-leave-to {
  transform: translateY(14px);
  opacity: 0;
}

/* Context Menu */
.ctx-menu {
  position: fixed;
  z-index: var(--z-index-dropdown, 1000);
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

  .grid-scroll {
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

  .queue-floating-drawer {
    left: 8px;
    bottom: 58px;
    width: calc(100% - 16px);
  }
}
</style>
