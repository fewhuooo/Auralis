<template>
  <div class="workspace-container">
    <div
      v-if="tier2Open && !drawerPinned && !drawerOpenedByHover"
      class="tier2-backdrop"
      @click="closeUnpinnedDrawer"
    />

    <div
      v-if="tier2Open && !drawerPinned && drawerOpenedByHover"
      class="tier2-hover-bridge"
      @mouseenter="handleDrawerMouseEnter"
      @mouseleave="handleDrawerMouseLeave"
    />

    <!-- ===== TIER-2: Expandable / Floating Drawer ===== -->
    <aside
      class="tier2-drawer"
      :class="{ 'is-open': tier2Open, 'is-pinned': drawerPinned, 'is-resizing': isResizing }"
      :style="drawerPinned && tier2Open ? { width: tier2Width + '%' } : undefined"
      @mouseenter="handleDrawerMouseEnter"
      @mouseleave="handleDrawerMouseLeave"
    >
      <!-- Files Mode -->
      <div v-if="tier2Mode === 'files'" class="drawer-content">
        <div class="drawer-header">
          <h3 class="drawer-title">{{ t(messages.learningFiles) }}</h3>
          <div class="drawer-header-actions">
            <button
              type="button"
              class="drawer-pin-btn"
              :class="{ 'is-pinned': drawerPinned }"
              :title="drawerPinned ? '取消锁定抽屉' : '锁定抽屉'"
              :aria-label="drawerPinned ? '取消锁定抽屉' : '锁定抽屉'"
              @click="toggleDrawerPin"
            >
              <IconPin :size="14" :stroke-width="2" />
            </button>
            <button class="drawer-action" @click="openRegisterModal" :title="t(messages.addFile)" :aria-label="t(messages.addFile)">
              <IconPlus :size="15" :stroke-width="2.4" />
            </button>
          </div>
        </div>

        <div class="drawer-list" v-if="activeSourceFiles.length > 0">
          <div
            v-for="file in activeSourceFiles"
            :key="file.id"
            class="drawer-item"
            :class="{ 'is-active': selectedFileId === file.id }"
            @click="selectFile(file.id); closeUnpinnedDrawer()"
          >
            <div class="drawer-item-body">
              <span class="drawer-item-name">{{ file.name }}<DocumentProcessingDot :source-id="file.id" /></span>
              <span class="drawer-item-meta">{{ (file.fileSize / (1024 * 1024)).toFixed(1) }} MB</span>
            </div>
            <button
              v-if="file.ingestionStatus === 'READY'"
              class="drawer-item-note"
              type="button"
              title="材料笔记 / AI 概览"
              aria-label="打开材料笔记"
              @click.stop="openFileAiNote(file.id)"
            >
              <IconNotes :size="14" :stroke-width="1.9" />
            </button>
            <button
              class="drawer-item-delete"
              type="button"
              :disabled="deletingFileId === file.id"
              :aria-label="t(messages.deleteNamedFile, { name: file.name })"
              :title="t(messages.deleteFile)"
              @click.stop="handleDeleteFile(file)"
            >
              <IconX :size="14" :stroke-width="2" />
            </button>
          </div>
        </div>
        <div class="drawer-empty" v-else>
          <span>{{ t(messages.noFiles) }}</span>
        </div>
      </div>

      <!-- Notes Mode -->
      <div v-else-if="tier2Mode === 'notes'" class="drawer-content">
        <div class="drawer-header">
          <h3 class="drawer-title">笔记</h3>
          <div class="drawer-header-actions">
            <button
              type="button"
              class="drawer-pin-btn"
              :class="{ 'is-pinned': drawerPinned }"
              :title="drawerPinned ? '取消锁定抽屉' : '锁定抽屉'"
              :aria-label="drawerPinned ? '取消锁定抽屉' : '锁定抽屉'"
              @click="toggleDrawerPin"
            >
              <IconPin :size="14" :stroke-width="2" />
            </button>
            <button
              type="button"
              class="drawer-action"
              title="新建独立笔记"
              aria-label="新建独立笔记"
              @click="createStandaloneNote"
            >
              <IconPlus :size="15" :stroke-width="2.4" />
            </button>
          </div>
        </div>

        <div class="notes-drawer-list">
          <section class="note-drawer-section">
            <div class="drawer-section-label">学科总览</div>
            <div
              class="note-drawer-card"
              :class="{
                'is-active': centerView === 'note'
                  && ((subjectAiNote && activeEditorNote?.id === subjectAiNote.id)
                    || (!activeEditorNote && noteScopeContext?.kind === 'subject')),
              }"
              @click="openSubjectAiNote"
            >
              <div class="note-drawer-card-main">
                <div class="note-drawer-card-title">
                  {{ subjectAiNote?.title || `${activeSubject?.name || '本学科'} · 总览笔记` }}
                </div>
                <div class="note-drawer-card-meta">
                  <span v-if="subjectOverviewGenerating" class="note-drawer-badge is-generating">生成中…</span>
                  <span v-else-if="subjectAiNote && noteStore.pendingAiUpdates[subjectAiNote.id]" class="note-drawer-badge is-pending">待确认更新</span>
                  <span v-else-if="subjectAiNote && isSubjectOverviewStale" class="note-drawer-badge is-stale">可更新</span>
                  <span v-else-if="subjectAiNote" class="note-drawer-badge is-ready">已生成</span>
                  <span v-else-if="subjectOverviewError" class="note-drawer-badge is-error">生成失败</span>
                  <span v-else class="note-drawer-badge">未生成</span>
                </div>
              </div>
            </div>
          </section>

          <section class="note-drawer-section">
            <div class="drawer-section-label">我的笔记 · {{ drawerUserNotes.length }}</div>
            <div v-if="drawerUserNotes.length === 0" class="note-drawer-empty">
              暂无笔记，点击右上角 + 创建
            </div>
            <div
              v-for="note in drawerUserNotes"
              :key="note.id"
              class="note-drawer-card"
              :class="{ 'is-active': centerView === 'note' && activeEditorNote?.id === note.id }"
              @click="openNoteInEditor(note.id)"
            >
              <div class="note-drawer-card-main">
                <div class="note-drawer-card-title">{{ note.title }}</div>
                <div class="note-drawer-card-meta">
                  <span v-if="note.noteKind === 'FILE_AI'" class="note-drawer-badge is-ready">材料笔记</span>
                  <span class="note-drawer-time">{{ timeAgo(note.updatedAt || note.createdAt || '') }}</span>
                </div>
              </div>
              <button
                v-if="note.noteKind === 'STANDALONE'"
                type="button"
                class="note-drawer-delete"
                title="删除笔记"
                aria-label="删除笔记"
                @click.stop="handleDeleteNote(note.id)"
              >
                <IconTrash :size="13" :stroke-width="1.9" />
              </button>
            </div>
          </section>
        </div>
      </div>
    </aside>

    <!-- Splitter 1 -->
    <div class="resizer" v-show="tier2Open && drawerPinned" @mousedown="startResizeLeft"></div>

    <!-- ===== CENTER: Main Workspace ===== -->
    <main class="workspace-center">
      <!-- Micro Status Bar (Hidden in Note view so WorkspaceNoteEditor toolbar owns the unified header) -->
      <header v-if="centerView !== 'note'" class="center-status-bar">
        <div class="status-left">
          <span v-if="centerView === 'preview' && selectedFile" class="status-file">
            <IconFileText :size="14" :stroke-width="1.6" class="status-icon" /> {{ selectedFile.name }}
          </span>
          <span v-else-if="centerView === 'blocks'" class="status-file">
            <IconNotes :size="14" :stroke-width="1.6" class="status-icon" /> {{ t(messages.blocksCount, { count: subjectBlocks.length }) }}
          </span>
          <span v-else-if="centerView === 'review'" class="status-file">{{ t(messages.reviewFor, { name: activeSubject?.name ?? '' }) }}</span>
          <span v-else-if="centerView === 'stats'" class="status-file">{{ t(messages.statsFor, { name: activeSubject?.name ?? '' }) }}</span>
          <span v-else class="status-file">{{ activeSubject?.name }}</span>
        </div>
        <div class="status-right">
          <div v-if="centerView === 'preview' && selectedFile" class="preview-status-controls" :aria-label="t(messages.previewControls)">
            <div class="preview-control-group preview-zoom-controls" :aria-label="t(messages.zoomControls)">
              <button type="button" class="preview-status-button preview-status-button-icon" :title="t(messages.zoomOut)" @click="filePreviewRef?.zoomOut()">−</button>
              <span class="preview-zoom-value" aria-live="polite">{{ previewZoomLabel }}</span>
              <button type="button" class="preview-status-button preview-status-button-icon" :title="t(messages.zoomIn)" @click="filePreviewRef?.zoomIn()">＋</button>
              <button type="button" class="preview-status-button preview-status-button-wide" :title="t(messages.resetZoom)" @click="filePreviewRef?.resetZoom()">{{ t(messages.reset) }}</button>
              <button type="button" class="preview-status-button preview-status-button-wide" :title="t({ 'zh-CN': '适应宽度', en: 'Fit width', ja: '幅に合わせる' })" @click="filePreviewRef?.fitWidth()">{{ t({ 'zh-CN': '适宽', en: 'Fit W', ja: '幅' }) }}</button>
              <button type="button" class="preview-status-button preview-status-button-wide" :title="t({ 'zh-CN': '适应整页', en: 'Fit page', ja: 'ページ全体' })" @click="filePreviewRef?.fitPage()">{{ t({ 'zh-CN': '整页', en: 'Fit P', ja: '全体' }) }}</button>
            </div>
            <div class="preview-control-group preview-rotation-controls" :aria-label="t(messages.rotationControls)">
              <button type="button" class="preview-status-button preview-status-button-icon" :title="t(messages.rotateLeft)" :aria-label="t(messages.rotateLeft)" @click="filePreviewRef?.rotateLeft()">
                <IconArrowBackUp :size="14" :stroke-width="1.9" aria-hidden="true" />
              </button>
              <span class="preview-rotation-value" aria-live="polite">{{ previewRotation }}°</span>
              <button type="button" class="preview-status-button preview-status-button-icon" :title="t(messages.rotateRight)" :aria-label="t(messages.rotateRight)" @click="filePreviewRef?.rotateRight()">
                <IconArrowForwardUp :size="14" :stroke-width="1.9" aria-hidden="true" />
              </button>
            </div>
          </div>
          <button
            v-if="centerView === 'preview' && selectedFile && selectedFile.ingestionStatus === 'READY'"
            type="button"
            class="preview-status-button preview-status-button-wide"
            title="打开材料笔记与 AI 概览"
            @click="openFileAiNote(selectedFile.id)"
          >材料笔记</button>
          <span class="status-page" v-if="centerView === 'preview'">{{ t(messages.filePreview) }}</span>
        </div>
      </header>

      <!-- Center Content -->
      <div class="center-body">
        <!-- Collapse Left Button -->
        <button class="edge-collapse edge-left" @click="toggleTier2Panel" :title="tier2Open ? t(messages.collapseLeft) : t(messages.expandLeft)">
          <IconChevronLeft v-if="tier2Open" :size="12" :stroke-width="2.5" />
          <IconChevronRight v-else :size="12" :stroke-width="2.5" />
        </button>

        <Transition name="workspace-view-fade" mode="out-in">
          <SubjectReviewPane
            v-if="centerView === 'review'"
            :key="'review-' + subjectId"
            :subject-id="subjectId"
            :initial-review-state="initialReviewState"
            @back="handleReviewOrStatsBack"
          />

          <SubjectStatsPane
            v-else-if="centerView === 'stats'"
            :key="'stats-' + subjectId"
            :subject-id="subjectId"
            @back="handleReviewOrStatsBack"
            @open-source="handleStatsOpenSource"
          />

          <WorkspaceNoteEditor
            v-else-if="centerView === 'note'"
            ref="noteEditorRef"
            :key="'note'"
            :note="activeEditorNote"
            :pending-ai-update="activePendingAiUpdate"
            :overview-conflicts="activeOverviewConflicts"
            :has-conflict="Boolean(activeEditorNote && noteStore.noteConflicts[activeEditorNote.id])"
            :is-ai-generating="activeNoteAiGenerating"
            :ai-error="activeNoteAiError"
            :can-trigger-ai-generate="canTriggerActiveNoteAi"
            :context-title="activeNoteContextTitle"
            :is-saving="Boolean(activeEditorNote && ((savingCountByNoteId[activeEditorNote.id] ?? 0) > 0 || busyNoteActionIds.has(activeEditorNote.id)))"
            :external-sync-version="noteExternalSyncVersion"
            @save="handleSaveNote"
            @create-blank="createBlankNoteFromEditor"
            @trigger-ai="triggerActiveNoteAi"
            @stop-ai="stopActiveNoteAi"
            @delete-note="handleDeleteNote"
            @apply-ai-update="handleApplyPendingAiUpdate"
            @dismiss-ai-update="handleDismissPendingAiUpdate"
            @resolve-overview-conflict="resolveActiveOverviewConflict"
            @resolve-conflict="handleResolveNoteConflict"
          />

          <div
            v-else-if="centerView === 'preview' && selectedFile"
            :key="'preview-' + selectedFile.id"
            ref="previewPaneWrapperRef"
            class="preview-pane-wrapper"
            @mouseup="updateSelectionPosition('preview')"
            @keyup="updateSelectionPosition('preview')"
            @scroll.passive="updateSelectionPosition('preview')"
          >
            <div v-if="selectedFile.ingestionStatus === 'FAILED'" class="file-processing-alert-banner">
              <div class="file-processing-alert-text">
                <span class="file-processing-alert-badge">{{ t(messages.processingFailed) }}</span>
                <span class="file-processing-alert-msg">{{ selectedFile.safeErrorDetail || t(messages.processingIncomplete) }}</span>
              </div>
              <button
                type="button"
                class="file-processing-alert-btn"
                :disabled="retryingSourceId === selectedFile.id"
                @click="handleRetryFileProcessing(selectedFile.id)"
              >
                {{ retryingSourceId === selectedFile.id ? t(messages.retrying) : t(messages.retryProcessing) }}
              </button>
            </div>

            <FilePreview
              ref="filePreviewRef"
              :file="selectedFile"
              :bare="true"
              @preview-error="handlePreviewError"
              @control-ready="previewControlsReady = $event"
              @zoom-change="handlePreviewZoomChange"
              @rotation-change="previewRotation = $event"
              @page-change="handlePreviewPageChange"
              @text-selected="handleTextSelected"
            />

            <footer class="preview-page-footer" :aria-label="t(messages.documentPages)">
              <button type="button" class="preview-page-button" :disabled="previewPage <= 1" @click="filePreviewRef?.prevPage()">{{ t(messages.previousPage) }}</button>
              <label class="preview-page-count">
                <input
                  v-model="previewPageInput"
                  type="text"
                  inputmode="numeric"
                  class="preview-page-input"
                  :aria-label="t(messages.documentPages)"
                  @keydown.enter.prevent="commitWorkspacePageJump"
                  @blur="commitWorkspacePageJump"
                />
                <span>/ {{ previewPageCount }}</span>
              </label>
              <button type="button" class="preview-page-button" :disabled="previewPage >= previewPageCount" @click="filePreviewRef?.nextPage()">{{ t(messages.nextPage) }}</button>
            </footer>
          </div>

          <!-- Knowledge Blocks Grid -->
          <div v-else-if="centerView === 'blocks'" key="blocks-view" class="blocks-workspace">
            <div class="blocks-top-bar">
              <div class="blocks-search-wrapper">
                <IconSearch :size="14" :stroke-width="1.8" class="search-icon" />
                <input
                  v-model="blockSearchQuery"
                  class="blocks-search-input"
                  :placeholder="t(messages.searchBlocks)"
                />
                <button
                  v-if="blockSearchQuery"
                  class="search-clear-btn"
                  :title="t(messages.clearSearch)"
                  @click="blockSearchQuery = ''"
                >
                  <IconX :size="12" />
                </button>
              </div>

              <div class="blocks-bar-actions">
                <span class="blocks-count-badge">
                  {{ t(messages.resultsCount, { count: filteredBlocks.length }) }}
                </span>
                <button class="blocks-add-btn" @click="openCreateDialog">
                  <IconPlus :size="14" :stroke-width="2.2" class="blocks-add-icon" />
                  <span>{{ t(messages.addBlock) }}</span>
                </button>
              </div>
            </div>

            <div class="blocks-grid" v-if="filteredBlocks.length > 0">
              <div
                v-for="block in filteredBlocks"
                :key="block.id"
                class="block-card"
                :class="{ 'is-selected': selectedBlock?.id === block.id }"
                role="button"
                tabindex="0"
                :aria-label="t(messages.viewNamedBlock, { name: block.title || t(messages.untitledBlock) })"
                @click="handleBlockClick(block)"
                @keydown.enter="handleBlockClick(block)"
              >
                <div class="block-card-header">
                  <div class="block-title-row">
                    <IconNotes :size="14" :stroke-width="1.8" class="block-title-badge-icon" />
                    <h4 class="block-title" :title="block.title">{{ block.title || t(messages.untitledBlock) }}</h4>
                    <span v-if="blockStore.knowledgeBlockConflicts[block.id]" class="block-time">{{ t(messages.updateNotSynced) }}</span>
                    <span v-else-if="blockStore.pendingKnowledgeBlockUpdates[block.id]" class="block-time">{{ t(messages.pendingSync) }}</span>
                  </div>
                  <div class="block-card-hover-actions">
                    <button
                      type="button"
                      class="card-action-btn"
                      :class="{ 'is-copied': copiedBlockId === block.id }"
                      :title="copiedBlockId === block.id ? t(messages.copied) : t(messages.copyBlock)"
                      :aria-label="copiedBlockId === block.id ? t(messages.copied) : t(messages.copyBlock)"
                      @click.stop="handleCopyCardContent(block)"
                    >
                      <IconCheck v-if="copiedBlockId === block.id" :size="13" :stroke-width="2.2" class="copy-success-icon" />
                      <IconCopy v-else :size="13" :stroke-width="1.8" />
                    </button>
                    <button
                      type="button"
                      class="card-action-btn danger"
                      :title="t(messages.deleteBlock)"
                      :aria-label="t(messages.deleteBlock)"
                      @click.stop="handleDeleteBlockCard(block.id, block.version)"
                    >
                      <IconTrash :size="13" :stroke-width="1.8" />
                    </button>
                  </div>
                </div>

                <div class="block-card-body">
                  <div
                    class="block-preview modal-markdown-body"
                    v-if="block.content"
                    v-html="renderMarkdown(block.content)"
                  ></div>
                  <p class="block-preview empty" v-else>{{ t(messages.noDetails) }}</p>
                </div>

                <div class="block-footer">
                  <div class="block-source-wrapper" v-if="block.source" :title="t(messages.sourceName, { name: block.source })">
                    <IconFileText :size="11.5" :stroke-width="1.6" />
                    <span class="block-source-text">{{ block.source }}</span>
                  </div>
                  <span
                    v-if="blockReviewStateById[block.id]"
                    class="block-review-badge"
                    :class="`is-${blockReviewStateById[block.id]}`"
                  >
                    {{ blockReviewStateLabel(blockReviewStateById[block.id]) }}
                  </span>
                  <div class="block-time-wrapper" :title="block.time">
                    <IconHistory :size="11.5" :stroke-width="1.6" />
                    <span>{{ timeAgo(block.time) }}</span>
                  </div>
                </div>
              </div>
            </div>

            <!-- Empty Knowledge Blocks Onboarding -->
            <div class="onboarding-workspace blocks-empty-workspace" v-else>
              <div class="onboarding-header" style="margin-bottom: 28px;">
                <div class="empty-icon-halo">
                  <IconNotes :size="36" :stroke-width="1.6" class="empty-halo-svg" />
                </div>
                <h3 style="font-size: 17px; font-weight: 750; color: var(--text-primary); letter-spacing: -0.015em; margin-bottom: 8px;">{{ t(messages.emptyKnowledge) }}</h3>
                <p style="font-size: 13px; color: var(--text-muted); line-height: 1.6;">{{ t(messages.emptyKnowledgeHint) }}</p>
              </div>
              <div class="onboarding-grid" style="max-width: 640px; margin: 0 auto;">
                <div class="onboarding-card" @click="openCreateDialog">
                  <div class="onboarding-card-icon">
                    <IconPlus :size="24" :stroke-width="2" />
                  </div>
                  <div class="onboarding-card-body">
                    <h4>{{ t(messages.createBlock) }}</h4>
                    <p>{{ t(messages.createBlockHint) }}</p>
                    <button class="onboarding-card-btn">{{ t(messages.createManually) }}</button>
                  </div>
                </div>
                <div class="onboarding-card" @click="tier2Mode = 'files'; tier2Open = true; centerView = 'overview'">
                  <div class="onboarding-card-icon">
                    <IconFileText :size="24" :stroke-width="2" />
                  </div>
                  <div class="onboarding-card-body">
                    <h4>{{ t(messages.linkMaterials) }}</h4>
                    <p>{{ t(messages.linkMaterialsHint) }}</p>
                    <button class="onboarding-card-btn">{{ t(messages.viewMaterials) }}</button>
                  </div>
                </div>
              </div>
            </div>
          </div>

          <!-- Default: Subject Onboarding Overview -->
          <div v-else key="onboarding-view" class="onboarding-workspace">
            <div class="onboarding-header">
              <div class="onboarding-emoji">
                <ElIcon :size="60">
                  <component :is="getSubjectIconComponent(activeSubject?.icon)" />
                </ElIcon>
              </div>
              <h2 class="onboarding-title">{{ t(messages.workspaceWelcome, { name: activeSubject?.name ?? '' }) }}</h2>
              <p class="onboarding-subtitle">{{ activeSubject?.description || t(messages.workspaceDescription) }}</p>
            </div>

            <div
              class="onboarding-drag-capsule"
              :class="{ 'is-dragover': isOnboardingDragOver }"
              role="button"
              tabindex="0"
              @click="openRegisterModal"
              @keydown.enter.prevent="openRegisterModal"
              @keydown.space.prevent="openRegisterModal"
              @dragover.prevent="isOnboardingDragOver = true"
              @dragleave.prevent="isOnboardingDragOver = false"
              @drop.prevent="handleOnboardingFileDrop"
            >
              <IconUpload :size="16" :stroke-width="2" />
              <span>{{ t(messages.dropMaterials) }}</span>
            </div>
          </div>
        </Transition>

        <!-- Collapse Right Button -->
        <button class="edge-collapse edge-right" @click="rightCollapsed = !rightCollapsed" :title="rightCollapsed ? t(messages.expandAi) : t(messages.collapseAi)">
          <IconChevronRight v-if="rightCollapsed" :size="12" :stroke-width="2.5" />
          <IconChevronLeft v-else :size="12" :stroke-width="2.5" />
        </button>
      </div>
    </main>

    <!-- Splitter 2 -->
    <div class="resizer" v-show="!rightCollapsed" @mousedown="startResizeRight"></div>

    <!-- ===== RIGHT: AI Assistant ===== -->
    <aside class="workspace-right" :class="{ 'is-open': !rightCollapsed, 'is-resizing': isResizing }" :style="{ width: !rightCollapsed ? rightWidth + '%' : '0px' }">
      <div class="ai-header">
        <button
          class="ai-model-switch ai-file-switch"
          :class="{ 'is-locked': isScopeLocked || isAiDisplayStreaming }"
          :title="isScopeLocked ? t(messages.scopeLocked) : aiSourceSummaryTitle"
          @click="handleScopeSwitchClick"
        >
          <span class="model-icon-top">
            <IconBooks v-if="isAllAiSourcesSelected" :size="15" :stroke-width="1.8" />
            <IconFiles v-else-if="aiSourceSelectedCount > 1" :size="15" :stroke-width="1.8" />
            <IconFileText v-else :size="15" :stroke-width="1.8" />
          </span>
          <span class="model-text">{{ aiSourceSummaryText }}</span>
          <IconChevronDown class="chevron-icon" :class="{ 'is-rotated': showModelMenu }" :size="12" :stroke-width="2" />
        </button>
        <div class="dropdown-mask" v-if="showModelMenu" @click="showModelMenu = false" style="position: fixed; inset: 0; z-index: 3;"></div>
        <div v-if="showModelMenu" class="ai-model-menu ai-file-menu" style="z-index: 4;" @click.stop>
          <div class="ai-menu-section-header">
            <span>{{ t(messages.referenceScope) }}</span>
          </div>
          <div class="mini-menu-item" :class="{ 'is-active': isAllAiSourcesSelected }" @click="selectAllAiSources">
            <span class="mini-menu-icon"><IconBooks :size="16" :stroke-width="1.8" /></span>
            <div class="mini-menu-text">
              <span class="mini-menu-label" :class="{ 'is-active': isAllAiSourcesSelected }">{{ t(messages.allMaterials) }}</span>
              <span class="mini-menu-desc">{{ t(messages.allMaterialsHint) }}</span>
            </div>
          </div>

          <template v-if="activeSourceFiles.length > 0">
            <div class="ai-menu-divider"></div>
            <div class="ai-menu-section-header">
              <span>{{ t(messages.linkedFiles) }}</span>
              <span class="ai-menu-header-count" v-if="aiSourceSelectedCount > 0 && !isAllAiSourcesSelected">
                {{ t(messages.selectedReferences, { selected: aiSourceSelectedCount, total: readyAiSourceCount }) }}
              </span>
            </div>
            <div
              v-for="file in activeSourceFiles"
              :key="file.id"
              class="mini-menu-item"
              :class="{ 'is-active': isAiSourceSelected(file.id), 'is-disabled': file.ingestionStatus !== 'READY' }"
              :aria-disabled="file.ingestionStatus !== 'READY'"
              :title="file.ingestionStatus !== 'READY' ? t(messages.indexingRequired) : undefined"
              @click="toggleAiSource(file.id)"
            >
              <span class="mini-menu-icon"><IconFileText :size="16" :stroke-width="1.8" /></span>
              <div class="mini-menu-text">
                <div class="mini-menu-label-row">
                  <span class="mini-menu-label" :class="{ 'is-active': isAiSourceSelected(file.id) }">{{ file.name }}</span>
                  <span class="mini-menu-current-tag" v-if="file.id === selectedFileId">{{ t(messages.currentFileTag) }}</span>
                </div>
                <span class="mini-menu-desc">{{ (file.fileSize / (1024 * 1024)).toFixed(1) }} MB</span>
              </div>
            </div>
          </template>
        </div>
        <div class="ai-header-actions">
          <button
            type="button"
            class="ai-clear ai-history-toggle"
            :class="{ 'is-active': showChatHistoryDrawer }"
            :title="t(messages.chatHistory)"
            :aria-label="t(messages.chatHistory)"
            :aria-expanded="showChatHistoryDrawer"
            @click="toggleChatHistoryDrawer"
          >
            <IconHistory :size="15" :stroke-width="2" />
          </button>
          <button class="ai-clear" @click="handleNewChatClick" :title="t(messages.newConversationHint)" :aria-label="t(messages.refreshConversation)">
            <IconRotate :size="16" :stroke-width="2" />
          </button>
        </div>
      </div>

      <!-- AI Chat History Drawer -->
      <div v-if="showChatHistoryDrawer" class="dropdown-mask" @click="showChatHistoryDrawer = false" style="position: fixed; inset: 0; z-index: 9;"></div>
      <div v-if="showChatHistoryDrawer" class="ai-history-drawer" role="region" :aria-label="t(messages.chatHistory)" @click.stop>
        <div class="ai-history-header">
          <span class="ai-history-title">{{ t(messages.chatHistory) }}</span>
          <button type="button" class="ai-history-close" @click="showChatHistoryDrawer = false" :aria-label="t(messages.clearSearch)">
            <IconX :size="14" :stroke-width="2" />
          </button>
        </div>
        <div v-if="isLoadingChatHistory" class="ai-history-empty">正在加载历史对话...</div>
        <div v-else-if="subjectChatSessions.length === 0" class="ai-history-empty">{{ t(messages.noChatHistory) }}</div>
        <div v-else class="ai-history-list">
          <div
            v-for="session in subjectChatSessions"
            :key="session.id"
            class="ai-history-item"
            :class="{ 'is-active': session.id === chatStore.activeSessionId, 'is-disabled': isAiDisplayStreaming }"
          >
            <template v-if="renamingSessionId === session.id">
              <input
                v-model="renamingSessionTitle"
                type="text"
                class="ai-history-rename-input"
                maxlength="240"
                :disabled="isRenamingSession"
                @keydown.enter.prevent="!$event.isComposing && commitRenameSession(session)"
                @keydown.esc.prevent="cancelRenameSession"
                @click.stop
              />
              <button
                type="button"
                class="ai-history-action-btn"
                title="保存"
                :disabled="isRenamingSession || !renamingSessionTitle.trim()"
                @click.stop="commitRenameSession(session)"
              >
                <IconCheck :size="13" :stroke-width="2" />
              </button>
              <button
                type="button"
                class="ai-history-action-btn"
                title="取消"
                :disabled="isRenamingSession"
                @click.stop="cancelRenameSession"
              >
                <IconX :size="13" :stroke-width="2" />
              </button>
            </template>
            <template v-else>
              <button
                type="button"
                class="ai-history-select-btn"
                :disabled="isAiDisplayStreaming"
                @click="selectHistorySession(session)"
              >
                <span class="ai-history-item-title">{{ session.title || '未命名对话' }}</span>
                <span class="ai-history-item-meta">{{ timeAgo(session.updatedAt || session.createdAt || '') }}</span>
              </button>
              <div class="ai-history-item-actions">
                <button
                  type="button"
                  class="ai-history-action-btn"
                  :disabled="isAiDisplayStreaming"
                  :title="t(messages.renameConversation)"
                  :aria-label="t(messages.renameConversation)"
                  @click.stop="startRenameSession(session)"
                >
                  <IconPencil :size="13" :stroke-width="1.9" />
                </button>
                <button
                  type="button"
                  class="ai-history-action-btn danger"
                  :disabled="isAiDisplayStreaming || deletingSessionIds.has(session.id)"
                  :title="t(messages.deleteConversation)"
                  :aria-label="t(messages.deleteConversation)"
                  @click.stop="deleteHistorySession(session)"
                >
                  <IconTrash :size="13" :stroke-width="1.9" />
                </button>
              </div>
            </template>
          </div>
        </div>
      </div>

      <!-- Locked-Scope File Switch Prompt -->
      <div v-if="showLockedScopeSwitchBanner && selectedFile" class="ai-scope-switch-banner" role="status">
        <div class="ai-scope-switch-text">
          <span class="ai-scope-switch-hint">{{ t(messages.lockedScopeSwitchHint) }}</span>
          <button
            type="button"
            class="ai-scope-switch-cta"
            @click="startNewChatForCurrentFile"
          >
            {{ t(messages.startNewChatForCurrentFile) }}
          </button>
        </div>
        <button
          type="button"
          class="ai-scope-switch-close"
          aria-label="忽略提示"
          @click="dismissLockedScopeBanner"
        >
          <IconX :size="13" :stroke-width="2" />
        </button>
      </div>

        <!-- Chat Flow -->
        <div
          class="ai-messages"
          ref="chatScrollRef"
          @mouseup="updateSelectionPosition('chat')"
          @keyup="updateSelectionPosition('chat')"
          @scroll.passive="handleChatContainerScroll"
          @wheel="handleChatWheel"
          @touchstart.passive="handleTouchStart"
          @touchmove.passive="handleTouchMove"
        >
          <div class="ai-welcome" v-if="chatMessages.length === 0">
            <div class="ai-welcome-inner">
              <div class="welcome-hero">
                <h3 class="welcome-title">{{ t(messages.chatWelcome) }}</h3>
                <p class="welcome-subtitle">{{ aiSourceSummaryTitle }}</p>
              </div>
              <div class="starter-cards">
                <button
                  v-for="item in presetQuestions"
                  :key="item.prompt"
                  type="button"
                  class="starter-card"
                  @click="sendPreset(item.prompt)"
                >
                  <span class="starter-card-title">{{ t(item.label) }}</span>
                  <span class="starter-card-hint">{{ t(item.hint) }}</span>
                </button>
              </div>
            </div>
          </div>
        
        <div
          v-for="msg in chatMessages"
          :key="msg.id"
          class="chat-msg-row"
          :class="msg.role"
        >
          <div class="chat-bubble-wrapper">
            <div class="chat-bubble">
              <div class="chat-content" v-if="msg.role === 'user'">
                <div v-if="msg.quoteText" class="chat-bubble-quote-snippet">
                  <span class="bubble-quote-bar"></span>
                  <span class="bubble-quote-content">“{{ msg.quoteText }}”</span>
                </div>
                <div class="chat-message-text-selection">{{ msg.content }}</div>
              </div>
              <div class="chat-content ai-reply" v-else>
                <template v-if="msg.status !== 'FAILED'">
                  <ChatProcessArea
                    v-if="msg.reasoningText || (msg.tools && msg.tools.length > 0) || (msg.processTimeline && msg.processTimeline.length > 0)"
                    :reasoning="msg.reasoningText"
                    :tools="msg.tools"
                    :timeline="msg.processTimeline"
                    :streaming="false"
                    :has-content="true"
                  />
                  <ChatContentRenderer
                    class="chat-message-text-selection"
                    :parts="msg.parts"
                    :streaming="false"
                    :busy="!canSendWorkspaceChat"
                    @submit="submitChatActivity"
                  />
                  <div class="chat-msg-citations" v-if="msg.citations && msg.citations.length > 0">
                    <button
                      type="button"
                      class="citation-collapse-pill"
                      :aria-expanded="isCitationsExpanded(msg.id)"
                      @click="toggleCitations(msg.id)"
                    >
                      <IconFileText :size="12" :stroke-width="2" class="citation-title-icon" />
                      <span>{{ t(messages.referencedSources, { count: msg.citations.length }) }}</span>
                      <IconChevronDown class="citation-chevron" :class="{ 'is-expanded': isCitationsExpanded(msg.id) }" :size="12" :stroke-width="2" />
                    </button>
                    <div v-if="isCitationsExpanded(msg.id)" class="citation-chips">
                      <button
                        v-for="(cite, idx) in msg.citations"
                        :key="`${cite.sourceId}-${cite.chunkId ?? idx}`"
                        type="button"
                        class="citation-chip"
                        :title="cite.quote ? `${cite.title}：${cite.quote}` : t(messages.openSource, { name: cite.title })"
                        @click="handleCitationClick(cite)"
                      >
                        <span class="citation-idx">[{{ idx + 1 }}]</span>
                        <span class="citation-name">{{ cite.title }}</span>
                      </button>
                    </div>
                  </div>
                </template>

                <div v-if="chatStore.recoverableTarget && chatStore.recoverableTarget.attemptId === msg.attemptId" class="chat-msg-interrupted-bar is-unknown">
                  <span class="interrupted-hint">{{ t(messages.unknownRun) }}</span>
                  <button type="button" class="chat-retry-reply-btn" :disabled="chatStore.isRecovering" @click="handleRecoverUnknown">
                    <IconRotate :size="12" :stroke-width="2" />
                    <span>{{ chatStore.isRecovering ? t(messages.recovering) : t(messages.recoverStatus) }}</span>
                  </button>
                </div>
                <div v-else-if="(msg.status === 'FAILED' || msg.status === 'INTERRUPTED') && !isAiStreaming" class="chat-msg-interrupted-bar">
                  <span class="interrupted-hint">{{ msg.status === 'FAILED' ? t(messages.generationFailed) : t(messages.partialReply) }}</span>
                  <button v-if="canSendWorkspaceChat" type="button" class="chat-retry-reply-btn" @click="handleRetryAssistantMessage(msg.id)">
                    <IconRotate :size="12" :stroke-width="2" />
                    <span>{{ t(messages.retryReply) }}</span>
                  </button>
                </div>

                <div
                  v-if="!isAiDisplayStreaming && msg.content && (msg.status === 'COMPLETED' || msg.status === 'INTERRUPTED')"
                  class="chat-msg-footer"
                >
                  <button
                    type="button"
                    class="chat-footer-btn"
                    @click="copyAssistantReply(msg.content)"
                  >
                    <IconCopy :size="12" :stroke-width="1.8" />
                    <span>{{ t(messages.copyReply) }}</span>
                  </button>
                  <button
                    v-if="isLastAssistantMessage(msg.id) && canSendWorkspaceChat && !chatStore.recoverableTarget"
                    type="button"
                    class="chat-footer-btn"
                    @click="handleRegenerateAssistantMessage(msg.id)"
                  >
                    <IconRotate :size="12" :stroke-width="1.8" />
                    <span>{{ t(messages.regenerateReply) }}</span>
                  </button>
                  <button
                    type="button"
                    class="chat-footer-btn"
                    @click="saveAssistantReplyAsBlock(msg.content)"
                  >
                    <IconPlus :size="12" :stroke-width="1.8" />
                    <span>{{ t(messages.saveReplyAsBlock) }}</span>
                  </button>
                  <button
                    type="button"
                    class="chat-footer-btn"
                    @click="appendAssistantReplyToNote(msg.content)"
                  >
                    <IconNotes :size="12" :stroke-width="1.8" />
                    <span>{{ t(messages.appendToNote) }}</span>
                  </button>
                  <button
                    type="button"
                    class="chat-footer-btn"
                    @click="createTaskFromAssistantReply(msg.content)"
                  >
                    <IconCalendarPlus :size="12" :stroke-width="1.8" />
                    <span>{{ t(messages.createTaskAction) }}</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="chat-msg-row assistant" v-if="isAiDisplayStreaming">
          <div class="chat-bubble-wrapper">
            <div class="chat-bubble">
              <div class="chat-content ai-reply">
                <ChatProcessArea
                  v-if="(isAiDisplayStreaming && !streamingContent && streamingParts.length === 0) || Boolean(streamingReasoning) || (streamingTools && streamingTools.length > 0) || (streamingProcessTimeline && streamingProcessTimeline.length > 0)"
                  :reasoning="streamingReasoning"
                  :tools="streamingTools"
                  :timeline="streamingProcessTimeline"
                  :streaming="isAiStreaming"
                  :has-content="Boolean(streamingContent || streamingParts.length > 0)"
                  @complete="handleThinkingComplete"
                  @drain-change="handleProcessDrainChange"
                  @progress="handleRendererProgress"
                />
                <template v-if="isThinkingComplete && (streamingContent || streamingParts.length > 0)">
                  <ChatContentRenderer
                    :parts="streamingParts"
                    :streaming="isAiStreaming"
                    :settling="isStreamSettling"
                    :busy="isAiDisplayStreaming"
                    @submit="submitChatActivity"
                    @drain-change="handleRendererDrainChange"
                    @text-progress="handleRendererProgress"
                  />
                  <span
                    v-if="isAiStreaming && streamingParts.length > 0 && streamingParts[streamingParts.length - 1]?.kind === 'block'"
                    class="stream-block-cursor-dot"
                    aria-hidden="true"
                  />
                </template>
              </div>
            </div>
          </div>
        </div>

        <div v-if="chatStore.recoverableTarget" class="chat-recover-banner" role="alert">
          <span class="chat-recover-message">{{ t(messages.recoverConversationHint) }}</span>
          <button
            type="button"
            class="chat-recover-btn"
            :disabled="chatStore.isRecovering"
            @click="handleRecoverUnknown"
          >
            {{ chatStore.isRecovering ? t(messages.recoveringConversation) : t(messages.recoverStatus) }}
          </button>
        </div>
        <div v-else-if="chatStore.lastError" class="chat-error" role="alert">
          <span class="chat-error-message">{{ chatStore.lastError }}</span>
          <button
            v-if="chatStore.lastErrorCode === 'CHAT_SCOPE_CONFLICT'"
            type="button"
            class="chat-error-retry"
            @click="clearChat"
          >{{ t(messages.startNewConversation) }}</button>
          <button
            v-else-if="pendingChatMessage"
            type="button"
            class="chat-error-retry"
            :disabled="!canSendWorkspaceChat"
            @click="retryChat"
          >{{ t(messages.retry) }}</button>
        </div>
      </div>

      <!-- 意图感知磁吸悬浮胶囊：距底 >= 50px 或主动上滑时脱离自动跟随 -->
      <Transition name="scroll-pill-fade">
        <button
          v-if="isAutoScrollLocked && chatMessages.length > 0"
          type="button"
          class="chat-scroll-resume-pill"
          @click="resumeAutoScroll"
        >
          <span v-if="isAiDisplayStreaming" class="resume-pill-pulse-dot" />
          <span class="resume-pill-arrow">↓</span>
          <span class="resume-pill-text">{{ t(messages.backToLatest) }}</span>
        </button>
      </Transition>

      <!-- Input Box -->
      <div class="ai-input-area">
        <!-- Quoted Selection Banner: 文字添加到提问的 UI -->
        <Transition name="quote-fade">
          <div v-if="quotedSelection" class="chat-selection-quote-card">
            <div class="quote-header">
              <div class="quote-tag">
                <span>{{ t(messages.quotedText) }}</span>
                <span class="quote-length">{{ t(messages.quoteLength, { count: quotedSelection.length }) }}</span>
              </div>
              <button
                type="button"
                class="quote-remove-btn"
                :title="t(messages.removeQuote)"
                :aria-label="t(messages.removeQuote)"
                @click="quotedSelection = ''"
              >
                <IconX :size="12" :stroke-width="2" />
              </button>
            </div>
            <div class="quote-text" :title="quotedSelection">
              {{ quotedSelection }}
            </div>
          </div>
        </Transition>

        <div class="ai-input-wrapper ai-chat-capsule">
          <textarea
            ref="chatInputRef"
            v-model="chatInput"
            class="ai-input"
            :placeholder="quotedSelection ? t(messages.quotedChatPlaceholder) : t(messages.chatPlaceholder)"
            rows="1"
            @keydown.enter.exact="handleChatKeydown"
            @compositionstart="handleCompositionStart"
            @compositionend="handleCompositionEnd"
            @input="autoResizeInput"
          ></textarea>
          <button
            class="ai-send-btn"
            :class="{ 'is-ready': !isAiStreaming && (chatInput.trim() || quotedSelection), 'is-stopping': isAiStreaming }"
            :disabled="!canUseWorkspaceChat || Boolean(chatStore.recoverableTarget) || (!isAiStreaming && (!canSendWorkspaceChat || (!chatInput.trim() && !quotedSelection)))"
            @click="isAiStreaming ? chatStore.requestCancel() : sendChat()"
            :title="chatStore.recoverableTarget ? t(messages.recoverBeforeSending) : (isAiStreaming ? t(messages.stopGeneration) : t(messages.sendMessage))"
            :aria-label="chatStore.recoverableTarget ? t(messages.recoverBeforeSending) : (isAiStreaming ? t(messages.stopGeneration) : t(messages.sendMessage))"
          >
            <span v-if="isAiStreaming" class="ai-stop-square" aria-hidden="true" />
            <IconArrowUp v-else :size="16" :stroke-width="2" />
          </button>
        </div>
      </div>
    </aside>

    <!-- AI Refine Loading -->
    <Transition name="refine-fade">
      <div v-if="isRefiningAi" class="refine-overlay">
        <div class="refine-card">
          <div class="refine-spinner"></div>
          <span class="refine-text">{{ aiRefiningText }}</span>
        </div>
      </div>
    </Transition>

    <DocumentNotReadyDialog
      v-model="showNotReadyDialog"
      :file-name="blockingProcessingFile?.name || selectedFile?.name || t(messages.currentFile)"
      @cancel="showNotReadyDialog = false"
      @go-profile="goToProcessingCenter"
    />
    <KnowledgeBlockEditor
      v-model="showKnowledgeEditor"
      :initial-content="selectedText"
      :is-saving="isCreatingKnowledgeBlock"
      @cancel="showKnowledgeEditor = false"
      @save="saveKnowledgeBlock"
    />

    <Teleport to="body">
      <Transition name="selection-bubble-pop">
        <div
          v-if="selectedText && selectionPosition"
          class="selection-actions floating-selection-bubble"
          :style="{
            top: `${selectionPosition.top}px`,
            left: `${selectionPosition.left}px`,
            transform: selectionPosition.showBelow ? 'translate(-50%, 0)' : 'translate(-50%, -100%)',
          }"
          role="toolbar"
          :aria-label="t(messages.selectionActions)"
          @mousedown.stop.prevent
        >
          <span class="selection-summary">{{ t(messages.selectionLength, { count: selectedText.length }) }}</span>
          <span class="selection-divider" aria-hidden="true"></span>
          <button type="button" class="selection-btn action-quote" @click="addSelectionToChat">
            <IconMessageCircle :size="13" :stroke-width="2" />
            <span>{{ t(selectionScope === 'chat' ? messages.addToNextQuestion : messages.addToQuestion) }}</span>
          </button>
          <button type="button" class="selection-btn action-save" @click="saveSelection">
            <IconNotes :size="13" :stroke-width="2" />
            <span>{{ t(messages.saveAsBlock) }}</span>
          </button>
          <button type="button" class="selection-btn action-task" @click="createTaskFromSelection">
            <IconCalendarPlus :size="13" :stroke-width="2" />
            <span>{{ t(messages.createTaskAction) }}</span>
          </button>
          <button type="button" class="selection-dismiss" :aria-label="t(messages.clearSelection)" :title="t(messages.clearSelection)" @click="clearSelection">
            <IconX :size="13" />
          </button>
        </div>
      </Transition>
    </Teleport>

    <!-- Register File Modal -->
    <FileRegisterDialog
      v-model="showRegisterModal"
      :title="t(messages.registerFile)"
      :is-uploading="isUploading"
      :upload-progress="uploadProgress"
      :upload-stage="uploadStage"
      :default-subject-id="subjectId"
      :initial-file="droppedFile"
      :accepted-extensions="SUPPORTED_UPLOAD_EXTENSIONS"
      :accept="SUPPORTED_UPLOAD_EXTENSIONS.join(',')"
      :disabled="!registerForm.subjectId || !droppedFile || isUploading"
      @submit="handleRegisterFile"
    />

    <!-- Create Task Modal -->
    <TaskCreateDialog
      v-model="showTaskModal"
      :title="t(messages.createTask)"
      :submit-text="t(messages.addToSchedule)"
      :initial-name="taskDraftTitle"
      :initial-desc="taskDraftDesc"
      :fixed-subject-id="activeSubject?.id"
      :fixed-subject-name="activeSubject?.name"
      :saving="isSavingTask"
      @submit="handleAddTask"
    />

    <!-- Block Detail / Edit Modal -->
    <WorkspaceKnowledgeBlockDialog
      v-model="blockDialogVisible"
      :mode="blockDialogMode"
      :block="selectedBlock"
      :edit-baseline="blockEditBaseline"
      :active-subject-name="activeSubject?.name"
      :is-saving="isSavingBlockEdit || isResolvingBlockConflict || (blockDialogMode === 'create' && isCreatingKnowledgeBlock)"
      :edit-warning="blockEditWarning"
      :can-review-latest="!!selectedBlock && selectedBlock.version !== blockEditBaseline?.version && !selectedBlockConflict"
      :remote-conflict="selectedBlockConflict?.remote"
      @update:mode="blockDialogMode = $event"
      @save="handleSaveBlockFromDialog"
      @review-latest="reviewLatestBlock"
      @resolve-conflict="handleResolveBlockConflict"
      @delete="handleDeleteBlock"
      @copy="handleCopyBlockContent"
      @close="closeBlockDialog"
    />
  </div>
</template>

<script setup lang="ts">
import { ref, computed, onMounted, onUnmounted, watch, nextTick } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { locale, t, type Message } from '@/i18n'
import { messages } from './workspaceMessages'
import { storeToRefs } from 'pinia'
import { renderMarkdown } from '@/utils/markdown'
import { ElIcon, ElNotification, ElMessage, ElMessageBox } from 'element-plus'
import {
  IconFileText,
  IconX,
  IconArrowBackUp,
  IconArrowForwardUp,
  IconChevronLeft,
  IconChevronRight,
  IconChevronDown,
  IconPin,
  IconSearch,
  IconUpload,
  IconRotate,
  IconArrowUp,
  IconPlus,
  IconNotes,
  IconBooks,
  IconFiles,
  IconMessageCircle,
  IconCheck,
  IconTrash,
  IconHistory,
  IconCopy,
  IconPencil,
  IconCalendarPlus
} from '@tabler/icons-vue'
import 'element-plus/theme-chalk/el-notification.css'
import 'element-plus/theme-chalk/el-message.css'
import 'element-plus/theme-chalk/el-message-box.css'
import 'element-plus/theme-chalk/el-select.css'
import 'element-plus/theme-chalk/el-option.css'

import FilePreview from '@/components/FilePreview.vue'
import ChatContentRenderer from '@/components/chat/ChatContentRenderer.vue'
import ChatProcessArea from '@/components/chat/ChatProcessArea.vue'
import type { ChatProcessTimelineItem, ChatToolActivity } from '@/services/aiStreamReducer'
import { canFinishStreamSettling } from '@/utils/chatProcessFormat'
import { evaluatePcScrollEvent, isPcNearBottom, shouldPcAutoScroll } from '@/utils/chatSmartScroll'
import DocumentProcessingDot from '@/components/documentProcessing/DocumentProcessingDot.vue'
import DocumentNotReadyDialog from '@/components/documentProcessing/DocumentNotReadyDialog.vue'
import KnowledgeBlockEditor from '@/components/knowledge/KnowledgeBlockEditor.vue'
import WorkspaceKnowledgeBlockDialog from '@/components/knowledge/WorkspaceKnowledgeBlockDialog.vue'
import WorkspaceNoteEditor from '@/components/subject/WorkspaceNoteEditor.vue'
import SubjectReviewPane from '@/components/subject/SubjectReviewPane.vue'
import SubjectStatsPane from '@/components/subject/SubjectStatsPane.vue'
import FileRegisterDialog from '@/components/asset/FileRegisterDialog.vue'
import TaskCreateDialog from '@/components/task/TaskCreateDialog.vue'
import { useKnowledgeStore } from '@/store/useKnowledgeStore'
import { useAuthStore } from '@/store/useAuthStore'
import { useSubjectStore } from '@/store/useSubjectStore'
import { useTaskStore } from '@/store/useTaskStore'
import { useAssetStore } from '@/store/useAssetStore'
import { useSourceStore } from '@/store/useSourceStore'
import { useChatStore, type ChatSession } from '@/store/useChatStore'
import { useNoteStore } from '@/store/useNoteStore'
import { useReviewStore } from '@/store/useReviewStore'
import { useWorkspaceNavStore } from '@/store/useWorkspaceNavStore'
import { useDocumentProcessingStore } from '@/store/useDocumentProcessingStore'
import type { ChatCitationView } from '@/types/chatProtocol'
import { copyTextSafely } from '@/utils/clipboard'
import { LocalQueryService } from '@/services/localCore'
import { getLocalRepository, getOverviewRepository, getScopedSqlDatabase } from '@/services/localDb'
import { LocalConflictError } from '@/services/localRepository'
import { OverviewGenerationService, hasUsableOverview } from '@/services/overviewGenerationService'
import { overviewFailureMessage } from '@/services/overviewFailurePolicy'
import { classifyClientError, logClientError } from '@/services/clientErrorPolicy'
import { documentProcessingRuntime } from '@/services/documentProcessing/runtime'
import { useOverviewApi } from '@/api/useOverviewApi'
import { useSourceApi } from '@/api/useSourceApi'
import { SyncScopeChangedError } from '@/api/request'
import { computeSubjectInputFingerprint, type OverviewRepository } from '@/services/overviewRepository'
import type { LocalSqlDatabase } from '@/services/localSchema'
import { OverviewResultsSyncService, runOverviewConflictResolutionOnce } from '@/services/overviewResultsSyncService'
import { subscribeOverviewCacheUpdated } from '@/services/overviewSyncWakeup'
import { subscribeProjectionChange } from '@/services/localProjectionEvents'
import { autoSyncEnabled } from '@/services/desktopPreferences'
import type { FileOverviewRecord, OverviewOperationHandle, OverviewRegenerationResult, SubjectOverviewRecord } from '@/types/overview'
import type { KnowledgeBlockModel, SourceFileModel } from '@/services/domainMappers'
import { getSubjectIconComponent } from '@/utils/subjectIcon'
import { SUPPORTED_UPLOAD_EXTENSIONS, validateUploadFile } from '@/utils/filePreview'
import { recordRecentFileVisit, recordRecentSubjectVisit } from '@/services/recentLearningTracker'

const route = useRoute()
const router = useRouter()
const blockStore = useKnowledgeStore()
const { recentBlocks } = storeToRefs(blockStore)
const authStore = useAuthStore()
const subjectStore = useSubjectStore()
const assetStore = useAssetStore()
const sourceStore = useSourceStore()
const chatStore = useChatStore()
const documentProcessingStore = useDocumentProcessingStore()
const { activeSubject } = storeToRefs(subjectStore)
const { activeSourceFiles } = storeToRefs(sourceStore)
const {
  messages: storedChatMessages,
  isStreaming: storedChatStreaming,
  streamingContent: storedStreamingContent,
  streamingReasoning: storedStreamingReasoning,
  streamingParts: storedStreamingParts,
  streamingTools: storedStreamingTools,
  streamingProcessTimeline: storedStreamingProcessTimeline,
  pendingMessage: storedPendingMessage,
} = storeToRefs(chatStore)
const taskStore = useTaskStore()
const noteStore = useNoteStore()
const reviewStore = useReviewStore()
const workspaceNavStore = useWorkspaceNavStore()
const isScopeLocked = computed(() => Boolean(chatStore.isBoundSession))
const boundScope = computed(() => {
  if (isScopeLocked.value && chatStore.activeSession?.chatScope) {
    return chatStore.activeSession.chatScope
  }
  return null
})

const subjectId = (() => {
  const mountedPath = route.path
  const mountedSubjectId = typeof route.params?.id === 'string' ? route.params.id : ''
  return computed(() => (route.path === mountedPath ? (route.params.id as string) : mountedSubjectId))
})()
const currentLearningScope = () => (
  authStore.user?.id && authStore.serverDeviceId
    ? { userId: authStore.user.id, serverDeviceId: authStore.serverDeviceId }
    : null
)
const timeAgo = (iso: string) => {
  if (!iso) return ''
  const m = Math.floor((Date.now() - new Date(iso).getTime()) / 60000)
  if (m < 1) return t(messages.justNow)
  const formatter = new Intl.RelativeTimeFormat(locale.value, { style: 'short' })
  if (m < 60) return formatter.format(-m, 'minute')
  const h = Math.floor(m / 60)
  if (h < 24) return formatter.format(-h, 'hour')
  return Number.isFinite(h) ? formatter.format(-Math.floor(h / 24), 'day') : ''
}

// ===== Tier-1 / Tier-2 State =====
const tier2Open = ref(false)
const drawerPinned = ref(false)
const drawerOpenedByHover = ref(false)
const tier2Mode = ref<'files' | 'notes'>('files')
const centerView = ref<'blocks' | 'preview' | 'note' | 'overview' | 'summary' | 'review' | 'stats'>('overview')
const rightCollapsed = ref(false)
const rightCollapsedBeforeReview = ref<boolean | null>(null)

const lastWorkspaceState = ref<{
  view: 'preview' | 'overview' | 'blocks' | 'note'
  tier2Open: boolean
  tier2Mode: 'files' | 'notes'
  selectedFileId: string | null
}>({
  view: 'overview',
  tier2Open: false,
  tier2Mode: 'files',
  selectedFileId: null,
})

const handleReviewOrStatsBack = () => {
  const previous = lastWorkspaceState.value
  if (previous) {
    centerView.value = previous.view
    tier2Open.value = previous.tier2Open
    tier2Mode.value = previous.tier2Mode
    if (previous.selectedFileId) {
      selectedFileId.value = previous.selectedFileId
    }
  } else if (selectedFileId.value) {
    centerView.value = 'preview'
    tier2Open.value = false
    tier2Mode.value = 'files'
  } else if (activeSourceFiles.value.length > 0) {
    selectedFileId.value = activeSourceFiles.value[0].id
    centerView.value = 'preview'
    tier2Open.value = false
    tier2Mode.value = 'files'
  } else {
    centerView.value = 'overview'
    tier2Open.value = false
    tier2Mode.value = 'notes'
  }

  if ((!route.params || route.params.id === subjectId.value) && (route.query.view || route.query.reviewState)) {
    const query = { ...route.query }
    delete query.view
    delete query.reviewState
    void router.replace({ query })
  }
}

const handleStatsOpenSource = async (sourceId: string) => {
  const targetSubjectId = subjectId.value
  const loginGeneration = authStore.loginGeneration
  const switchGen = currentSubjectSwitchGen
  const selectionGen = fileSelectionGen
  if (!activeSourceFiles.value.some((item) => item.id === sourceId && item.subjectId === targetSubjectId)) {
    await subjectStore.loadSourceFiles(targetSubjectId)
    if (!isComponentMounted || authStore.loginGeneration !== loginGeneration
      || currentSubjectSwitchGen !== switchGen || fileSelectionGen !== selectionGen || subjectId.value !== targetSubjectId) {
      return
    }
  }
  if (!activeSourceFiles.value.some((item) => item.id === sourceId && item.subjectId === targetSubjectId)) {
    return
  }
  tier2Open.value = false
  tier2Mode.value = 'files'
  await selectFile(sourceId)
}

const toggleDrawerPin = () => {
  drawerPinned.value = !drawerPinned.value
  drawerOpenedByHover.value = false
  workspaceNavStore.clearDrawerHover()
}

const closeUnpinnedDrawer = () => {
  if (!drawerPinned.value) {
    tier2Open.value = false
    drawerOpenedByHover.value = false
    workspaceNavStore.clearDrawerHover()
  }
}

const handleDrawerMouseEnter = () => {
  if (!drawerPinned.value && drawerOpenedByHover.value) {
    workspaceNavStore.keepDrawerHover()
  }
}

const handleDrawerMouseLeave = () => {
  if (!drawerPinned.value && drawerOpenedByHover.value) {
    workspaceNavStore.scheduleDrawerHoverClose(180)
  }
}

const leaveSectionToContent = () => {
  if (centerView.value !== 'blocks' && centerView.value !== 'review' && centerView.value !== 'stats') return
  centerView.value = selectedFileId.value ? 'preview' : 'overview'
  if ((!route.params || route.params.id === subjectId.value) && (route.query.view || route.query.reviewState)) {
    const query = { ...route.query }
    delete query.view
    delete query.reviewState
    void router.replace({ query })
  }
}

const toggleTier2 = (mode: 'files' | 'notes') => {
  const promotedHover = tier2Open.value && tier2Mode.value === mode && drawerOpenedByHover.value
  drawerOpenedByHover.value = false
  workspaceNavStore.clearDrawerHover()
  if (promotedHover) {
    leaveSectionToContent()
    return
  }
  if (tier2Open.value && tier2Mode.value === mode && centerView.value !== 'blocks' && centerView.value !== 'review' && centerView.value !== 'stats') {
    tier2Open.value = false
    return
  }
  tier2Mode.value = mode
  tier2Open.value = true
  leaveSectionToContent()
}

const toggleTier2Panel = () => { tier2Open.value = !tier2Open.value }

// ===== Left Resizer =====
const tier2Width = ref(25)
const rightWidth = ref(25)
const isResizing = ref(false)
let activeResizeCleanup: (() => void) | null = null

const stopActiveResize = () => {
  activeResizeCleanup?.()
}

const beginPaneResize = (e: MouseEvent, onDrag: (deltaPercent: number) => void) => {
  e.preventDefault()
  stopActiveResize()
  const containerEl = document.querySelector('.workspace-container')
  const containerWidth = containerEl ? containerEl.getBoundingClientRect().width : window.innerWidth
  if (containerWidth <= 0) return
  isResizing.value = true
  const startX = e.clientX
  const onMove = (ev: MouseEvent) => {
    const deltaPercent = ((ev.clientX - startX) / containerWidth) * 100
    onDrag(deltaPercent)
  }
  const cleanup = () => {
    if (activeResizeCleanup === cleanup) {
      activeResizeCleanup = null
    }
    isResizing.value = false
    document.removeEventListener('mousemove', onMove)
    document.removeEventListener('mouseup', cleanup)
    window.removeEventListener('blur', cleanup)
    document.body.style.cursor = ''
    document.body.style.userSelect = ''
  }
  activeResizeCleanup = cleanup
  document.body.style.cursor = 'col-resize'
  document.body.style.userSelect = 'none'
  document.addEventListener('mousemove', onMove)
  document.addEventListener('mouseup', cleanup)
  window.addEventListener('blur', cleanup)
}

const startResizeLeft = (e: MouseEvent) => {
  const startW = tier2Width.value
  beginPaneResize(e, (deltaPercent) => {
    tier2Width.value = Math.max(15, Math.min(45, startW + deltaPercent))
  })
}

const startResizeRight = (e: MouseEvent) => {
  const startW = rightWidth.value
  beginPaneResize(e, (deltaPercent) => {
    rightWidth.value = Math.max(15, Math.min(45, startW - deltaPercent))
  })
}

// ===== File summary =====
const selectedFileId = ref<string | null>(null)
const selectedText = ref('')
const quotedSelection = ref('')
const previewPaneWrapperRef = ref<HTMLElement | null>(null)
const selectionScope = ref<'preview' | 'chat' | null>(null)
const selectionPosition = ref<{ top: number; left: number; showBelow: boolean } | null>(null)
const showNotReadyDialog = ref(false)
const showKnowledgeEditor = ref(false)
const retryingSourceId = ref<string | null>(null)
const filePreviewRef = ref<InstanceType<typeof FilePreview> | null>(null)
const previewPage = ref(1)
const previewPageCount = ref(1)
const previewPageInput = ref('1')
const previewControlsReady = ref(false)
const previewZoomLabel = ref('100%')
const previewRotation = ref(0)

const commitWorkspacePageJump = () => {
  const parsed = Number.parseInt(previewPageInput.value, 10)
  if (!Number.isFinite(parsed)) {
    previewPageInput.value = String(previewPage.value)
    return
  }
  const clamped = Math.min(Math.max(1, previewPageCount.value), Math.max(1, parsed))
  previewPageInput.value = String(clamped)
  void filePreviewRef.value?.goToPage(clamped)
}

const handleRetryFileProcessing = async (sourceId: string) => {
  if (retryingSourceId.value === sourceId) return
  const targetSubjectId = subjectId.value
  const loginGeneration = authStore.loginGeneration
  retryingSourceId.value = sourceId
  try {
    await sourceStore.retrySourceProcessing(sourceId)
    if (!isComponentMounted || subjectId.value !== targetSubjectId || authStore.loginGeneration !== loginGeneration) return
    ElMessage.success('已重新发起文件解析')
  } catch (error) {
    if (error instanceof SyncScopeChangedError
      || !isComponentMounted || subjectId.value !== targetSubjectId || authStore.loginGeneration !== loginGeneration) {
      return
    }
    ElMessage.error(error instanceof Error ? error.message : '重试解析失败，请稍后再试')
  } finally {
    if (retryingSourceId.value === sourceId) {
      retryingSourceId.value = null
    }
  }
}

watch(selectedFileId, () => {
  previewPage.value = 1
  previewPageCount.value = 1
  previewPageInput.value = '1'
  previewControlsReady.value = false
  previewZoomLabel.value = '100%'
  previewRotation.value = 0
  selectedText.value = ''
  selectionScope.value = null
  selectionPosition.value = null
  quotedSelection.value = ''
})

const handlePreviewZoomChange = (state: { label?: string; scale: number }) => {
  previewZoomLabel.value = state.label || `${Math.round(state.scale * 100)}%`
}

const selectedFile = computed<SourceFileModel | null>(() => activeSourceFiles.value.find(f => f.id === selectedFileId.value) || null)
const selectedSourceId = computed(() => selectedFile.value?.id)
const deletingFileId = ref<string | null>(null)
const subjectOverviewRecord = ref<SubjectOverviewRecord | null>(null)
const fileOverviewRecords = ref<Record<string, FileOverviewRecord>>({})
const subjectOverviewGenerating = ref(false)
const generatingFileIds = ref<Set<string>>(new Set())
const isSubjectOverviewStale = ref(false)
const subjectOverviewManualError = ref<string | null>(null)
const fileOverviewManualErrors = ref<Record<string, string>>({})
const resolvingGenerationConflicts = ref<Set<string>>(new Set())
const selectedSummaryScope = ref<{ kind: 'file' | 'subject'; id: string } | null>(null)
let overviewRepository: OverviewRepository | null = null
let overviewGeneration: OverviewGenerationService | null = null
let unsubscribeOverviewCache: (() => void) | null = null

const subjectOverviewError = computed(() => subjectOverviewManualError.value
  || (subjectOverviewRecord.value?.status === 'FAILED'
    ? overviewFailureMessage(subjectOverviewRecord.value.errorCode)
    : null))

const getFileOverviewRecord = (file: SourceFileModel, allowUnknownRevision = false) => {
  const record = fileOverviewRecords.value[file.id]
  const revision = file.ingestionRevision
  return (revision ? record?.ingestionRevision === revision : allowUnknownRevision) ? record : undefined
}

const setFileGenerating = (fileId: string, generating: boolean) => {
  const next = new Set(generatingFileIds.value)
  if (generating) next.add(fileId); else next.delete(fileId)
  generatingFileIds.value = next
}

type ManualOverviewScope = { kind: 'file'; id: string } | { kind: 'subject'; id: string }
const manualOverviewHandles = new Map<string, OverviewOperationHandle>()
const manualOverviewLaunchTokens = new Map<string, symbol>()
const manualOverviewKey = (kind: 'file' | 'subject', id: string) => `${kind}:${id}`
const stopManualOverview = (kind: 'file' | 'subject', id: string) => {
  const key = manualOverviewKey(kind, id)
  const hadLaunch = manualOverviewLaunchTokens.delete(key)
  const handle = manualOverviewHandles.get(key)
  if (handle) {
    manualOverviewHandles.delete(key)
    handle.stop()
  }
  if (!handle && !hadLaunch) return
  if (kind === 'file') setFileGenerating(id, false)
  else subjectOverviewGenerating.value = false
}
const stopAllManualOverviews = () => {
  for (const key of new Set([...manualOverviewHandles.keys(), ...manualOverviewLaunchTokens.keys()])) {
    const separator = key.indexOf(':')
    stopManualOverview(key.slice(0, separator) as 'file' | 'subject', key.slice(separator + 1))
  }
}
watch(() => authStore.loginGeneration, () => {
  stopAllManualOverviews()
  overviewRepository = null
  overviewGeneration = null
}, { flush: 'sync' })
const runManualOverview = async (scope: ManualOverviewScope, handle: OverviewOperationHandle) => {
  const key = manualOverviewKey(scope.kind, scope.id)
  manualOverviewHandles.get(key)?.stop()
  manualOverviewHandles.set(key, handle)
  if (scope.kind === 'file') setFileGenerating(scope.id, true)
  else subjectOverviewGenerating.value = true
  try {
    const result = await handle
    if (manualOverviewHandles.get(key) !== handle) return
    if (applyManualOverviewResult(result, scope)) {
      await refreshOverviewCache()
      if (scope.kind === 'subject' && result.status !== 'LOCAL_EDIT_CONFLICT'
        && subjectOverviewRecord.value?.syncStatus === 'CONFLICT' && !subjectOverviewRecord.value.generationConflicts?.length) {
        void resolveSubjectOverviewConflict('LOCAL', true)
      }
    }
  } finally {
    if (manualOverviewHandles.get(key) === handle) {
      manualOverviewHandles.delete(key)
      if (scope.kind === 'file') setFileGenerating(scope.id, false)
      else subjectOverviewGenerating.value = false
    }
  }
}

const resolveGenerationEditConflict = async (scopeType: 'FILE' | 'SUBJECT', scopeId: string, revisionKey: string,
  clientWriteId: string, choice: 'KEEP_LOCAL' | 'USE_AI') => {
  const key = `${scopeType}:${clientWriteId}`
  if (resolvingGenerationConflicts.value.has(key) || !overviewRepository) return
  const userId = authStore.user?.id
  const serverDeviceId = authStore.serverDeviceId
  const capturedSubjectId = subjectId.value
  const capturedSwitchGeneration = currentSubjectSwitchGen
  const capturedRepository = overviewRepository
  const capturedFenceToken = capturedRepository.captureScopeFenceToken(scopeType,scopeId)
  const source = scopeType === 'FILE' ? activeSourceFiles.value.find(file => file.id === scopeId) : null
  const isCurrent = () => isComponentMounted && authStore.isAuthenticated && authStore.user?.id === userId
    && authStore.serverDeviceId === serverDeviceId && subjectId.value === capturedSubjectId
    && currentSubjectSwitchGen === capturedSwitchGeneration && overviewRepository === capturedRepository
    && capturedRepository.isScopeFenceTokenCurrent(capturedFenceToken)
    && (scopeType === 'SUBJECT' ? capturedSubjectId === scopeId
      : Boolean(source && activeSourceFiles.value.some(file => file.id === scopeId && file.subjectId === capturedSubjectId
        && file.ingestionStatus === 'READY' && file.ingestionRevision === revisionKey)))
  resolvingGenerationConflicts.value = new Set(resolvingGenerationConflicts.value).add(key)
  try {
    if (!isCurrent() || !userId || !serverDeviceId) return
    const candidate = (await capturedRepository.listOverviewOutbox()).find(item => item.clientWriteId === clientWriteId
      && item.scopeType === scopeType && item.scopeId === scopeId && item.revisionKey === revisionKey
      && item.state === 'CONFLICT' && item.errorCode === 'OVERVIEW_GENERATION_EDIT_CONFLICT')
    if (!candidate || !isCurrent()) return
    const validateInputs = async (database?: LocalSqlDatabase) => {
      if (scopeType !== 'SUBJECT' || choice !== 'USE_AI') return isCurrent()
      const readyFiles = activeSourceFiles.value.filter(file => file.ingestionStatus === 'READY' && file.ingestionRevision)
      const files: FileOverviewRecord[] = []
      for (const file of readyFiles) {
        const record = await capturedRepository.getFileOverview(file.id, file.ingestionRevision!, database)
        if (record && hasUsableOverview(record)) files.push(record)
      }
      if (!isCurrent()) return false
      const currentFingerprint = await computeSubjectInputFingerprint(files)
      return isCurrent() && Boolean(candidate.inputFingerprint && currentFingerprint === candidate.inputFingerprint)
    }
    if (!await validateInputs()) throw new Error('OVERVIEW_INPUT_CHANGED')
    const result = await capturedRepository.resolveGenerationEditConflict(clientWriteId,choice,isCurrent,validateInputs)
    if (!isCurrent()) return
    await refreshOverviewCache()
    if (result.status === 'CHANGED') ElMessage.warning('本机内容又有更新，请检查双方内容后重新选择。')
    else if (result.status === 'KEPT') ElMessage.success('已保留本机修改')
    else ElMessage.success('已采用生成结果并加入正常同步队列')
  } catch (error) {
    if (!isCurrent()) return
    const code = error instanceof Error ? error.message : ''
    if (code === 'OVERVIEW_INPUT_CHANGED' || code.endsWith('_STALE')) ElMessage.warning('资料已变化，生成结果未覆盖本机内容。')
    else if (code === 'OVERVIEW_GENERATION_CONFLICT_MISSING') ElMessage.warning('这项生成冲突已处理，请刷新后查看。')
    else ElMessage.error('冲突处理失败，请稍后重试。')
  } finally {
    const next = new Set(resolvingGenerationConflicts.value)
    next.delete(key)
    resolvingGenerationConflicts.value = next
  }
}
const resolveSubjectGenerationEditConflict = (payload: { clientWriteId: string; choice: 'KEEP_LOCAL' | 'USE_AI' }) => {
  return resolveGenerationEditConflict('SUBJECT',subjectId.value,'subject-v1',payload.clientWriteId,payload.choice)
}

const activeOverviewConflicts = computed(() => {
  if (activeNoteScopeResolved.value === 'SUBJECT') {
    return subjectOverviewRecord.value?.generationConflicts ?? []
  }
  if (activeNoteScopeResolved.value === 'FILE') {
    const fileId = activeEditorNote.value?.sourceId || noteScopeContext.value?.id
    if (!fileId) return []
    const file = activeSourceFiles.value.find(item => item.id === fileId)
    const record = file ? getFileOverviewRecord(file, true) : fileOverviewRecords.value[fileId]
    return record?.generationConflicts ?? []
  }
  return []
})

const resolveActiveOverviewConflict = (payload: { clientWriteId: string; choice: 'KEEP_LOCAL' | 'USE_AI' }) => {
  if (activeNoteScopeResolved.value === 'SUBJECT') {
    return resolveSubjectGenerationEditConflict(payload)
  }
  if (activeNoteScopeResolved.value === 'FILE') {
    const fileId = activeEditorNote.value?.sourceId || noteScopeContext.value?.id
    if (!fileId) return
    const file = activeSourceFiles.value.find(item => item.id === fileId)
    const record = file ? getFileOverviewRecord(file, true) : fileOverviewRecords.value[fileId]
    const revisionKey = record?.revisionKey || file?.ingestionRevision || record?.ingestionRevision
    if (!revisionKey) return
    return resolveGenerationEditConflict('FILE', fileId, revisionKey, payload.clientWriteId, payload.choice)
  }
}

const overviewSkipMessage = (code: string) => {
  if (code === 'SOURCE_NOT_READY' || code === 'SOURCE_NOT_ELIGIBLE') return '文件尚未处理完成'
  if (code === 'REVISION_MISMATCH') return '文件版本已变化，请刷新后重试'
  if (code === 'NO_USABLE_INPUT') return '没有可用于生成的内容'
  return '暂时无法生成，请刷新后重试'
}

const manualOverviewFailureMessage = (code: string) => {
  if (code === 'SOURCE_NOT_READY' || code === 'SOURCE_NOT_ELIGIBLE') return '文件尚未处理完成'
  if (code === 'REVISION_MISMATCH') return '文件版本已变化，请刷新后重试'
  if (code === 'NO_USABLE_INPUT') return '没有可用于生成的内容'
  return '生成失败，请重试'
}

const clearFileOverviewManualError = (fileId: string) => {
  const next = { ...fileOverviewManualErrors.value }
  delete next[fileId]
  fileOverviewManualErrors.value = next
}

const applyManualOverviewResult = (result: OverviewRegenerationResult, scope: ManualOverviewScope) => {
  if (result.status === 'LOCAL_EDIT_CONFLICT') return true
  if (result.status === 'STARTED') {
    if (scope.kind !== 'subject') ElMessage.success('已更新')
    if (scope.kind === 'subject') subjectOverviewManualError.value = null
    else clearFileOverviewManualError(scope.id)
    return true
  }
  if (result.status === 'SKIPPED' && result.code === 'ABORTED') return false
  const message = result.status === 'SKIPPED' ? overviewSkipMessage(result.code) : manualOverviewFailureMessage(result.code)
  if (scope.kind === 'subject') subjectOverviewManualError.value = message
  else fileOverviewManualErrors.value = { ...fileOverviewManualErrors.value, [scope.id]: message }
  if (result.status === 'SKIPPED') {
    if (scope.kind !== 'subject') ElMessage.warning(message)
  } else {
    if (scope.kind !== 'subject') ElMessage.error(message)
  }
  return false
}

let overviewCacheRefreshGeneration = 0
const refreshOverviewCache = async () => {
  const repository = overviewRepository
  if (!repository || repository.userId !== authStore.user?.id
    || repository.serverDeviceId !== authStore.serverDeviceId) return false
  const generation = ++overviewCacheRefreshGeneration
  const requestedSubjectId = subjectId.value
  const requestedFiles = activeSourceFiles.value
  const loginGeneration = authStore.loginGeneration
  const records = await Promise.all(requestedFiles.map(file => file.ingestionRevision
    ? repository.getFileOverview(file.id, file.ingestionRevision)
    : repository.getLatestFileOverview(file.id)))
  const subjectOverview = await repository.getSubjectOverview(requestedSubjectId)
  const staleness = await new LocalQueryService(getScopedSqlDatabase(repository.userId, repository.serverDeviceId))
    .getSubjectOverviewStaleness(repository.userId, repository.serverDeviceId, requestedSubjectId)
  const isStale = staleness.isStale
  if (!isComponentMounted || generation !== overviewCacheRefreshGeneration || subjectId.value !== requestedSubjectId
    || activeSourceFiles.value !== requestedFiles || authStore.loginGeneration !== loginGeneration
    || overviewRepository !== repository) return false
  fileOverviewRecords.value = Object.fromEntries(records.filter((record): record is FileOverviewRecord => record !== null).map(record => [record.sourceId, record]))
  subjectOverviewRecord.value = subjectOverview
  isSubjectOverviewStale.value = isStale
  if (subjectOverview?.syncStatus === 'CONFLICT' && !subjectOverview.generationConflicts?.length) {
    void resolveSubjectOverviewConflict('LOCAL', true)
  }
  if (typeof syncOverviewRecordsToNotes === 'function') {
    void syncOverviewRecordsToNotes(requestedSubjectId, requestedFiles, records, subjectOverview)
  }
  return true
}

const ensureOverviewRuntime = async () => {
  const userId = authStore.user?.id
  const serverDeviceId = authStore.serverDeviceId
  const loginGeneration = authStore.loginGeneration
  if (!userId || !serverDeviceId) return false
  if (!overviewRepository || overviewRepository.userId !== userId || overviewRepository.serverDeviceId !== serverDeviceId) {
    const repo = await getOverviewRepository(userId, serverDeviceId)
    if (!isComponentMounted || authStore.loginGeneration !== loginGeneration
      || authStore.user?.id !== userId || authStore.serverDeviceId !== serverDeviceId) {
      return false
    }
    overviewRepository = repo
    overviewGeneration = null
  }
  const runtime = documentProcessingRuntime.getSnapshot()
  const matchingRuntime = runtime?.userId === userId && runtime.serverDeviceId === serverDeviceId
    ? runtime
    : null
  if (matchingRuntime) {
    if (overviewGeneration !== matchingRuntime.overviewGeneration) overviewGeneration = matchingRuntime.overviewGeneration
  } else if (!overviewGeneration) {
    overviewGeneration = new OverviewGenerationService({
      api: useOverviewApi,
      repository: overviewRepository,
      sourceApi: useSourceApi,
      isFileGenerationEligible: async () => false,
      getLocalFileGenerationRevision: async () => null,
      listLocalFileOverviews: async (requestedSubjectId) => {
        await refreshOverviewCache()
        if (subjectId.value !== requestedSubjectId) return []
        return activeSourceFiles.value.flatMap(file => {
          const record = getFileOverviewRecord(file)
          return record ? [record] : []
        })
      },
    })
  }
  await refreshOverviewCache()
  return isComponentMounted && authStore.loginGeneration === loginGeneration
    && authStore.user?.id === userId && authStore.serverDeviceId === serverDeviceId
}

const resolveOverviewSyncConflict = (scopeType: 'FILE' | 'SUBJECT', scopeId: string, revisionKey: string, choice: 'LOCAL' | 'REMOTE', silent = false) => {
  if (silent && !autoSyncEnabled.value) return Promise.resolve()
  const userId = authStore.user?.id
  const serverDeviceId = authStore.serverDeviceId
  const loginGeneration = authStore.loginGeneration
  const capturedSubjectId = subjectId.value
  if (!authStore.isAuthenticated || !userId || !serverDeviceId) return Promise.resolve()
  const capturedRepository = overviewRepository
  const capturedFenceToken = capturedRepository?.captureScopeFenceToken(scopeType, scopeId)
  const isScopeCurrent = () => isComponentMounted && authStore.isAuthenticated && authStore.loginGeneration === loginGeneration
    && authStore.user?.id === userId && authStore.serverDeviceId === serverDeviceId && subjectId.value === capturedSubjectId
    && (!capturedRepository || Boolean(capturedFenceToken && overviewRepository === capturedRepository
      && capturedRepository.isScopeFenceTokenCurrent(capturedFenceToken)))
    && (scopeType === 'SUBJECT'
      ? capturedSubjectId === scopeId
      : activeSourceFiles.value.some(file => file.id === scopeId && file.ingestionRevision === revisionKey))
  const key = JSON.stringify([userId, serverDeviceId, scopeType, scopeId, revisionKey])
  const resolve = async () => {
    if (!isScopeCurrent() || !(await ensureOverviewRuntime()) || !overviewRepository || !isScopeCurrent()) return
    const localRepository = await getLocalRepository(userId,serverDeviceId)
    if (!isScopeCurrent()) return
    const isCurrent = isScopeCurrent
    const mapCurrentSources = async () => {
      if (!isCurrent()) return []
      const rows = await localRepository.list<Record<string, unknown>>('SOURCE', { includeDeleted: false })
      if (!isCurrent()) return []
      return rows.flatMap(row => {
        const value = row.value
        if (!value || typeof value.id !== 'string' || typeof value.type !== 'string'
          || typeof value.subjectId !== 'string' || typeof value.ingestionStatus !== 'string') return []
        return [{
          id: value.id, type: value.type, subjectId: value.subjectId, ingestionStatus: value.ingestionStatus,
          ingestionRevision: typeof value.ingestionRevision === 'string' ? value.ingestionRevision : null,
          deletedAt: row.deletedAt,
        }]
      })
    }
    const options = {
      sources: sourceStore.sources.map(source => ({
        id: source.id, type: source.type ?? 'FILE', subjectId: source.subjectId,
        ingestionStatus: source.ingestionStatus ?? '', ingestionRevision: source.ingestionRevision ?? null,
        deletedAt: source.deletedAt,
      })),
      subjectIds: subjectStore.subjects.map(subject => subject.id),
      isCurrent,
      isSourceCurrent: async (source: { id: string; ingestionRevision: string | null }) => {
        if (!isCurrent()) return false
        const row = await localRepository.read<Record<string, unknown>>('SOURCE', source.id)
        const value = row?.value
        return isCurrent() && Boolean(row && !row.deletedAt && value && value.id === source.id && value.type === 'FILE'
          && value.ingestionStatus === 'READY' && value.ingestionRevision === source.ingestionRevision)
      },
      isSubjectCurrent: async (id: string) => {
        if (!isCurrent()) return false
        const row = await localRepository.read<Record<string, unknown>>('SUBJECT', id)
        return isCurrent() && Boolean(row && !row.deletedAt && row.id === id)
      },
      getCurrentSources: mapCurrentSources,
    }
    if (silent && !autoSyncEnabled.value) return
    try {
      await new OverviewResultsSyncService(overviewRepository,userId,serverDeviceId)
        .resolveConflict(scopeType,scopeId,revisionKey,choice,options)
      if (options.isCurrent()) await refreshOverviewCache()
      if (!silent) {
        ElMessage.success(choice === 'LOCAL' ? '已提交本机总览同步' : '已采用云端总览')
      }
    } catch (error) {
      if (!silent) {
        const code = error instanceof Error ? error.message : ''
        if (code === 'OVERVIEW_INPUT_CHANGED') ElMessage.warning('资料已变化，本机总览未覆盖云端，请先重新生成。')
        else if (code === 'OVERVIEW_REMOTE_MISSING') ElMessage.warning('云端没有当前版本，保留本机总览并重试。')
        else if (code === 'OVERVIEW_SCOPE_CHANGED' || code.endsWith('_STALE')) ElMessage.warning('资料版本已变化，请刷新后重试。')
        else ElMessage.error('总览同步处理失败，请稍后重试。')
      }
    }
  }
  if (scopeType === 'SUBJECT' && choice === 'LOCAL' && silent) {
    return runOverviewConflictResolutionOnce(key, resolve)
  }
  return resolve()
}

const resolveSubjectOverviewConflict = (choice: 'LOCAL' | 'REMOTE' = 'LOCAL', silent = false) => {
  if (subjectId.value) void resolveOverviewSyncConflict('SUBJECT',subjectId.value,'subject-v1',choice, silent)
}

const regenerateFileOverview = async ({ fileId, mode }: { fileId: string; mode: 'OUTLINE' | 'ALL' }) => {
  const launchSubjectId = subjectId.value
  const loginGeneration = authStore.loginGeneration
  const key = manualOverviewKey('file', fileId)
  const launchToken = Symbol('manual-file-overview-launch')
  manualOverviewLaunchTokens.set(key, launchToken)
  setFileGenerating(fileId, true)
  try {
    if (!await ensureOverviewRuntime() || !overviewGeneration) {
      return
    }
    if (
      manualOverviewLaunchTokens.get(key) !== launchToken
      || !isComponentMounted
      || subjectId.value !== launchSubjectId
      || authStore.loginGeneration !== loginGeneration
      || !activeSourceFiles.value.some(file => file.id === fileId)
    ) {
      return
    }
    await runManualOverview({ kind: 'file', id: fileId }, overviewGeneration.regenerateFileOverview(fileId, mode))
  } finally {
    if (manualOverviewLaunchTokens.get(key) === launchToken) {
      manualOverviewLaunchTokens.delete(key)
    }
    if (!manualOverviewHandles.has(key) && !manualOverviewLaunchTokens.has(key)) {
      setFileGenerating(fileId, false)
    }
  }
}

const selectFile = async (id: string) => {
  if (selectedFileId.value === id) {
    selectedSummaryScope.value = null
    centerView.value = 'preview'
    return
  }
  ++fileSelectionGen
  selectedFileId.value = id
  selectedSummaryScope.value = null
  centerView.value = 'preview'
  const file = activeSourceFiles.value.find((item) => item.id === id)
  if (file && !isScopeLocked.value) {
    selectedAiSourceIds.value = [id]
    aiReferenceScope.value = 'AUTO'
    if (!chatStore.activeSession && !chatSessionInitialization) {
      await startFreshChatSession(file.name)
    }
  }
}

const handleDeleteFile = async (file: SourceFileModel) => {
  if (deletingFileId.value) return
  const targetSubjectId = subjectId.value
  const loginGeneration = authStore.loginGeneration
  try {
    await ElMessageBox.confirm(`确认删除文件“${file.name}”吗？关联的知识块将会保留。`, '删除文件', {
      confirmButtonText: '删除',
      cancelButtonText: '取消',
      type: 'warning'
    })
    if (!isComponentMounted || subjectId.value !== targetSubjectId || authStore.loginGeneration !== loginGeneration) {
      return
    }
    deletingFileId.value = file.id
    await subjectStore.deleteSourceFile(file.id)
    if (!isComponentMounted || authStore.loginGeneration !== loginGeneration) {
      return
    }
    if (subjectId.value === file.subjectId && selectedFileId.value === file.id) {
      const firstFile = activeSourceFiles.value.find((item) => item.subjectId === file.subjectId)
      if (firstFile) {
        void selectFile(firstFile.id)
      } else {
        selectedFileId.value = null
        selectedSummaryScope.value = null
        centerView.value = 'overview'
      }
    }
    ElMessage.success('已删除文件')
  } catch (error: any) {
    if (error === 'cancel' || (typeof SyncScopeChangedError !== 'undefined' && error instanceof SyncScopeChangedError)
      || !isComponentMounted || subjectId.value !== targetSubjectId || authStore.loginGeneration !== loginGeneration) {
      return
    }
    let message = error?.message || '删除失败'
    if (error?.name === 'ApiProblemError') {
      const status = error.status || error.problem?.status
      const code = error.problem?.code
      if (status === 401) message = '未登录，请先登录'
      else if (status === 404 || code === 'RESOURCE_NOT_FOUND') message = '文件不存在或已被删除'
      else if (status === 409 || code === 'RESOURCE_VERSION_CONFLICT') message = '版本冲突，请刷新后重试'
      else if (status >= 500) message = '后端服务异常，请稍后重试'
    }
    ElMessage.error(message)
  } finally {
    if (deletingFileId.value === file.id) {
      deletingFileId.value = null
    }
  }
}

const handlePreviewError = (message: string) => {
  ElMessage.warning(message)
}

const handlePreviewPageChange = (page: number, total: number) => {
  previewPage.value = page
  previewPageCount.value = Math.max(1, total)
  previewPageInput.value = String(page)
}

// ===== Workspace Markdown Notes & Overview-to-Note Bridge =====
const noteEditorRef = ref<InstanceType<typeof WorkspaceNoteEditor> | null>(null)
const noteExternalSyncVersion = ref(0)
const activeNoteId = ref<string | null>(null)
const noteScopeContext = ref<{ kind: 'subject' | 'file'; id: string } | null>(null)
const isCreatingNote = ref(false)
const busyNoteActionIds = ref<Set<string>>(new Set())
const savingCountByNoteId = ref<Record<string, number>>({})
const isAppendingReplyToNote = ref(false)
const isRenamingSession = ref(false)
const deletingSessionIds = ref<Set<string>>(new Set())

const resetTransientActionState = () => {
  isCreatingNote.value = false
  busyNoteActionIds.value = new Set()
  savingCountByNoteId.value = {}
  isAppendingReplyToNote.value = false
  isRenamingSession.value = false
  deletingSessionIds.value = new Set()
}

const subjectNotes = computed(() => noteStore.notesForSubject(subjectId.value))
const subjectAiNote = computed(() => noteStore.getSubjectAiNote(subjectId.value))
const drawerUserNotes = computed(() => subjectNotes.value.filter((item) => item.noteKind !== 'SUBJECT_AI'))

const activeEditorNote = computed(() => {
  if (activeNoteId.value) return noteStore.getNoteById(activeNoteId.value)
  if (!noteScopeContext.value) return null
  if (noteScopeContext.value.kind === 'subject') return subjectAiNote.value
  return noteStore.getFileAiNote(subjectId.value, noteScopeContext.value.id)
})

const activeNoteScopeResolved = computed<'FILE' | 'SUBJECT' | null>(() => {
  const current = activeEditorNote.value
  if (current?.noteKind === 'FILE_AI' && current.sourceId) return 'FILE'
  if (current?.noteKind === 'SUBJECT_AI') return 'SUBJECT'
  if (current) return null
  if (noteScopeContext.value?.kind === 'file') return 'FILE'
  if (noteScopeContext.value?.kind === 'subject') return 'SUBJECT'
  return null
})

const activePendingAiUpdate = computed(() => {
  const id = activeEditorNote.value?.id
  return id ? noteStore.pendingAiUpdates[id] ?? null : null
})

const activeNoteAiGenerating = computed(() => {
  if (activeNoteScopeResolved.value === 'SUBJECT') return subjectOverviewGenerating.value
  if (activeNoteScopeResolved.value === 'FILE') {
    const fileId = activeEditorNote.value?.sourceId || noteScopeContext.value?.id
    return fileId ? generatingFileIds.value.has(fileId) : false
  }
  return false
})

const activeNoteAiError = computed(() => {
  if (activeNoteScopeResolved.value === 'SUBJECT') return subjectOverviewError.value
  if (activeNoteScopeResolved.value === 'FILE') {
    const fileId = activeEditorNote.value?.sourceId || noteScopeContext.value?.id
    if (!fileId) return null
    const file = activeSourceFiles.value.find((item) => item.id === fileId)
    const record = file ? getFileOverviewRecord(file, true) : undefined
    return fileOverviewManualErrors.value[fileId]
      || (record?.status === 'FAILED' ? overviewFailureMessage(record.errorCode) : null)
  }
  return null
})

const canTriggerActiveNoteAi = computed(() => activeNoteScopeResolved.value !== null)

const activeNoteContextTitle = computed(() => {
  if (noteScopeContext.value?.kind === 'file') {
    const file = activeSourceFiles.value.find((item) => item.id === noteScopeContext.value?.id)
    return file ? `${file.name} · 笔记` : '材料笔记'
  }
  return `${activeSubject.value?.name || '本学科'} · 总览笔记`
})

const syncOverviewRecordsToNotes = async (
  targetSubjectId: string,
  files: SourceFileModel[],
  records: Array<FileOverviewRecord | null>,
  subjectOverview: SubjectOverviewRecord | null,
) => {
  const loginGeneration = authStore.loginGeneration
  const userId = authStore.user?.id
  const serverDeviceId = authStore.serverDeviceId
  const isStillCurrent = () => isComponentMounted && authStore.isAuthenticated
    && authStore.loginGeneration === loginGeneration && authStore.user?.id === userId
    && authStore.serverDeviceId === serverDeviceId && subjectId.value === targetSubjectId
  if (!isStillCurrent() || !targetSubjectId) return
  if (subjectOverview && (subjectOverview.outlineMarkdown?.trim() || subjectOverview.summaryMarkdown?.trim())) {
    const subjectTitle = activeSubject.value?.id === targetSubjectId
      ? activeSubject.value.name
      : subjectOverview.title || '学科'
    await noteStore.syncOverviewToInitialNote({
      subjectId: targetSubjectId,
      scope: 'SUBJECT',
      title: subjectTitle,
      outlineMarkdown: subjectOverview.outlineMarkdown,
      summaryMarkdown: subjectOverview.summaryMarkdown,
      generatedAt: subjectOverview.summaryGeneratedAt ?? subjectOverview.outlineGeneratedAt ?? subjectOverview.updatedAt,
    }).catch((error) => {
      if (!(error instanceof SyncScopeChangedError)) {
        console.warn('[SubjectWorkspace] failed to bridge subject overview to note', error)
      }
    })
  }
  for (let index = 0; index < files.length; index++) {
    if (!isStillCurrent()) return
    const file = files[index]
    const record = records[index]
    if (!file || !record || file.subjectId !== targetSubjectId) continue
    if (!hasUsableOverview(record)) continue
    if (file.ingestionRevision && record.ingestionRevision !== file.ingestionRevision) continue
    await noteStore.syncOverviewToInitialNote({
      subjectId: targetSubjectId,
      scope: 'FILE',
      sourceId: file.id,
      title: file.name,
      outlineMarkdown: record.outlineMarkdown,
      summaryMarkdown: record.summaryMarkdown,
      sourceIngestionRevision: file.ingestionRevision ?? record.ingestionRevision,
      generatedAt: record.summaryGeneratedAt ?? record.outlineGeneratedAt ?? record.updatedAt,
    }).catch((error) => {
      if (!(error instanceof SyncScopeChangedError)) {
        console.warn('[SubjectWorkspace] failed to bridge file overview to note', error)
      }
    })
  }
}

watch(activeSourceFiles, async () => {
  if (!isComponentMounted) return
  await refreshOverviewCache().catch(() => false)
}, { deep: true })

watch(() => activeSourceFiles.value, (files) => {
  if (!isComponentMounted) return
  const activeIds = new Set(files.map(file => file.id))
  if (selectedFileId.value && !activeIds.has(selectedFileId.value)) {
    selectedFileId.value = null
    if (selectedSummaryScope.value?.kind === 'file' && !activeIds.has(selectedSummaryScope.value.id)) {
      selectedSummaryScope.value = null
    }
    if (centerView.value === 'preview') {
      centerView.value = 'overview'
    }
  }
  if (
    (isScopeLocked.value || aiReferenceScope.value !== 'SELECTED_SOURCES')
    && selectedAiSourceIds.value.some(id => !activeIds.has(id))
  ) {
    selectedAiSourceIds.value = selectedAiSourceIds.value.filter(id => activeIds.has(id))
  }
}, { deep: true })

const openNoteInEditor = (noteId: string) => {
  const note = noteStore.getNoteById(noteId)
  if (!note) return
  activeNoteId.value = note.id
  noteScopeContext.value = note.noteKind === 'SUBJECT_AI'
    ? { kind: 'subject', id: note.subjectId }
    : note.noteKind === 'FILE_AI' && note.sourceId
      ? { kind: 'file', id: note.sourceId }
      : null
  centerView.value = 'note'
  closeUnpinnedDrawer()
}

const openSubjectAiNote = () => {
  const existing = subjectAiNote.value
  activeNoteId.value = existing?.id ?? null
  noteScopeContext.value = { kind: 'subject', id: subjectId.value }
  centerView.value = 'note'
  closeUnpinnedDrawer()
}

const openFileAiNote = (fileId: string) => {
  const existing = noteStore.getFileAiNote(subjectId.value, fileId)
  activeNoteId.value = existing?.id ?? null
  noteScopeContext.value = { kind: 'file', id: fileId }
  centerView.value = 'note'
  closeUnpinnedDrawer()
}

const executeCreateStandaloneNote = async (targetSubjectId: string) => {
  const created = await noteStore.createNote({
    subjectId: targetSubjectId,
    noteKind: 'STANDALONE',
    title: '未命名笔记',
    contentMarkdown: '',
  })
  return created
}

const createStandaloneNote = async () => {
  if (!subjectId.value || isCreatingNote.value) return
  const targetSubjectId = subjectId.value
  const loginGeneration = authStore.loginGeneration
  isCreatingNote.value = true
  try {
    const created = await executeCreateStandaloneNote(targetSubjectId)
    if (!isComponentMounted || subjectId.value !== targetSubjectId || authStore.loginGeneration !== loginGeneration) return
    openNoteInEditor(created.id)
  } catch (error) {
    if (error instanceof SyncScopeChangedError
      || !isComponentMounted || subjectId.value !== targetSubjectId || authStore.loginGeneration !== loginGeneration) {
      return
    }
    ElMessage.error(error instanceof Error ? error.message : '新建笔记失败')
  } finally {
    if (isComponentMounted && subjectId.value === targetSubjectId && authStore.loginGeneration === loginGeneration) {
      isCreatingNote.value = false
    }
  }
}

const createBlankNoteFromEditor = async () => {
  if (!subjectId.value || isCreatingNote.value) return
  const targetSubjectId = subjectId.value
  const loginGeneration = authStore.loginGeneration
  const scope = noteScopeContext.value
  isCreatingNote.value = true
  try {
    if (scope?.kind === 'file') {
      const file = activeSourceFiles.value.find((item) => item.id === scope.id)
      const created = await noteStore.createNote({
        subjectId: targetSubjectId,
        sourceId: scope.id,
        noteKind: 'FILE_AI',
        title: file ? `${file.name} · 笔记` : '材料笔记',
        contentMarkdown: '',
        sourceIngestionRevision: file?.ingestionRevision ?? null,
      })
      if (!isComponentMounted || subjectId.value !== targetSubjectId || authStore.loginGeneration !== loginGeneration) return
      activeNoteId.value = created.id
      return
    }
    if (scope?.kind === 'subject') {
      const created = await noteStore.createNote({
        subjectId: targetSubjectId,
        noteKind: 'SUBJECT_AI',
        title: `${activeSubject.value?.name || '本学科'} · 总览笔记`,
        contentMarkdown: '',
      })
      if (!isComponentMounted || subjectId.value !== targetSubjectId || authStore.loginGeneration !== loginGeneration) return
      activeNoteId.value = created.id
      return
    }
    const created = await executeCreateStandaloneNote(targetSubjectId)
    if (!isComponentMounted || subjectId.value !== targetSubjectId || authStore.loginGeneration !== loginGeneration) return
    openNoteInEditor(created.id)
  } catch (error) {
    if (error instanceof SyncScopeChangedError
      || !isComponentMounted || subjectId.value !== targetSubjectId || authStore.loginGeneration !== loginGeneration) {
      return
    }
    ElMessage.error(error instanceof Error ? error.message : '创建笔记失败')
  } finally {
    if (isComponentMounted && subjectId.value === targetSubjectId && authStore.loginGeneration === loginGeneration) {
      isCreatingNote.value = false
    }
  }
}

const handleSaveNote = async (payload: { noteId: string; title: string; contentMarkdown: string }) => {
  const targetSubjectId = subjectId.value
  const loginGeneration = authStore.loginGeneration
  savingCountByNoteId.value = {
    ...savingCountByNoteId.value,
    [payload.noteId]: (savingCountByNoteId.value[payload.noteId] ?? 0) + 1,
  }
  try {
    await noteStore.updateNote(payload.noteId, {
      title: payload.title,
      contentMarkdown: payload.contentMarkdown,
    })
  } catch (error) {
    if (error instanceof LocalConflictError) {
      await noteStore.loadLocalNotes().catch(() => undefined)
    }
    if (error instanceof SyncScopeChangedError
      || !isComponentMounted || subjectId.value !== targetSubjectId || authStore.loginGeneration !== loginGeneration) {
      return
    }
    ElMessage.error(error instanceof Error ? error.message : '保存笔记失败')
  } finally {
    if (isComponentMounted && subjectId.value === targetSubjectId && authStore.loginGeneration === loginGeneration) {
      const nextCount = (savingCountByNoteId.value[payload.noteId] ?? 1) - 1
      if (nextCount > 0) {
        savingCountByNoteId.value = { ...savingCountByNoteId.value, [payload.noteId]: nextCount }
      } else {
        const { [payload.noteId]: _cleared, ...remaining } = savingCountByNoteId.value
        savingCountByNoteId.value = remaining
      }
    }
  }
}

const handleResolveNoteConflict = async (payload: { noteId: string; mode: 'ACCEPT_REMOTE' | 'KEEP_LOCAL' }) => {
  if (busyNoteActionIds.value.has(payload.noteId)) return
  const targetSubjectId = subjectId.value
  const loginGeneration = authStore.loginGeneration
  busyNoteActionIds.value = new Set(busyNoteActionIds.value).add(payload.noteId)
  try {
    if (payload.mode === 'ACCEPT_REMOTE') {
      noteEditorRef.value?.discardPendingSave()
    }
    const resolved = await noteStore.resolveNoteConflict(payload.noteId, payload.mode)
    if (!isComponentMounted || subjectId.value !== targetSubjectId || authStore.loginGeneration !== loginGeneration) {
      return
    }
    if (resolved) {
      activeNoteId.value = resolved.id
      if (payload.mode === 'ACCEPT_REMOTE') {
        await nextTick()
        if (!isComponentMounted || subjectId.value !== targetSubjectId || authStore.loginGeneration !== loginGeneration) {
          return
        }
        noteExternalSyncVersion.value += 1
      }
    } else if (activeNoteId.value === payload.noteId) {
      activeNoteId.value = null
      noteScopeContext.value = null
    }
    ElMessage.success(payload.mode === 'ACCEPT_REMOTE' ? '已采用云端笔记版本' : '已保留本机修改并等待同步')
  } catch (error) {
    if (!isComponentMounted || subjectId.value !== targetSubjectId || authStore.loginGeneration !== loginGeneration) {
      return
    }
    ElMessage.error(error instanceof Error ? error.message : '处理笔记同步冲突失败')
  } finally {
    if (isComponentMounted && subjectId.value === targetSubjectId && authStore.loginGeneration === loginGeneration) {
      const next = new Set(busyNoteActionIds.value)
      next.delete(payload.noteId)
      busyNoteActionIds.value = next
    }
  }
}

const handleDeleteNote = async (noteId: string) => {
  if (busyNoteActionIds.value.has(noteId)) return
  const target = noteStore.getNoteById(noteId)
  if (!target) return
  const targetSubjectId = subjectId.value
  const loginGeneration = authStore.loginGeneration
  busyNoteActionIds.value = new Set(busyNoteActionIds.value).add(noteId)
  try {
    await ElMessageBox.confirm(`确认删除笔记“${target.title}”吗？`, '删除笔记', {
      confirmButtonText: '删除',
      cancelButtonText: '取消',
      type: 'warning',
    })
    if (!isComponentMounted || subjectId.value !== targetSubjectId || authStore.loginGeneration !== loginGeneration) {
      return
    }
    if (activeNoteId.value === noteId) {
      noteEditorRef.value?.discardPendingSave()
    }
    await noteStore.deleteNote(noteId)
    if (!isComponentMounted || subjectId.value !== targetSubjectId || authStore.loginGeneration !== loginGeneration) {
      return
    }
    if (activeNoteId.value === noteId) {
      activeNoteId.value = null
      noteScopeContext.value = null
      centerView.value = selectedFileId.value ? 'preview' : 'overview'
    }
    ElMessage.success('已删除笔记')
  } catch (error) {
    if (error === 'cancel' || error instanceof SyncScopeChangedError
      || !isComponentMounted || subjectId.value !== targetSubjectId || authStore.loginGeneration !== loginGeneration) {
      return
    }
    ElMessage.error(error instanceof Error ? error.message : '删除笔记失败')
  } finally {
    if (isComponentMounted && subjectId.value === targetSubjectId && authStore.loginGeneration === loginGeneration) {
      const next = new Set(busyNoteActionIds.value)
      next.delete(noteId)
      busyNoteActionIds.value = next
    }
  }
}

const triggerActiveNoteAi = () => {
  if (activeNoteScopeResolved.value === 'SUBJECT') {
    void handleOutlineAi()
    return
  }
  if (activeNoteScopeResolved.value === 'FILE') {
    const fileId = activeEditorNote.value?.sourceId || noteScopeContext.value?.id
    if (fileId) void regenerateFileOverview({ fileId, mode: 'ALL' })
  }
}

const stopActiveNoteAi = () => {
  if (activeNoteScopeResolved.value === 'SUBJECT') {
    stopManualOverview('subject', subjectId.value)
    return
  }
  if (activeNoteScopeResolved.value === 'FILE') {
    const fileId = activeEditorNote.value?.sourceId || noteScopeContext.value?.id
    if (fileId) stopManualOverview('file', fileId)
  }
}

const handleApplyPendingAiUpdate = async (payload: { noteId: string; mode: 'APPEND' | 'REPLACE' }) => {
  if (busyNoteActionIds.value.has(payload.noteId)) return
  const targetSubjectId = subjectId.value
  const loginGeneration = authStore.loginGeneration
  busyNoteActionIds.value = new Set(busyNoteActionIds.value).add(payload.noteId)
  try {
    if (payload.mode === 'APPEND') {
      const dirty = noteEditorRef.value?.consumePendingDraft()
      if (dirty && dirty.noteId === payload.noteId) {
        await noteStore.updateNote(dirty.noteId, {
          title: dirty.title,
          contentMarkdown: dirty.contentMarkdown,
        })
      }
      if (!isComponentMounted || subjectId.value !== targetSubjectId || authStore.loginGeneration !== loginGeneration) {
        return
      }
    } else {
      noteEditorRef.value?.discardPendingSave()
    }
    await noteStore.applyPendingAiUpdate(payload.noteId, payload.mode)
    if (!isComponentMounted || subjectId.value !== targetSubjectId || authStore.loginGeneration !== loginGeneration) {
      return
    }
    await nextTick()
    if (!isComponentMounted || subjectId.value !== targetSubjectId || authStore.loginGeneration !== loginGeneration) {
      return
    }
    noteExternalSyncVersion.value += 1
    ElMessage.success(payload.mode === 'APPEND' ? '已追加最新生成内容' : '已替换为最新笔记版本')
  } catch (error) {
    if (error instanceof SyncScopeChangedError
      || !isComponentMounted || subjectId.value !== targetSubjectId || authStore.loginGeneration !== loginGeneration) {
      return
    }
    ElMessage.error(error instanceof Error ? error.message : '应用更新失败')
  } finally {
    if (isComponentMounted && subjectId.value === targetSubjectId && authStore.loginGeneration === loginGeneration) {
      const next = new Set(busyNoteActionIds.value)
      next.delete(payload.noteId)
      busyNoteActionIds.value = next
    }
  }
}

const handleDismissPendingAiUpdate = (noteId: string) => {
  noteStore.dismissPendingAiUpdate(noteId)
}

const handleOutlineAi = async () => {
  const launchSubjectId = subjectId.value
  const loginGeneration = authStore.loginGeneration
  const key = manualOverviewKey('subject', launchSubjectId)
  const launchToken = Symbol('manual-subject-overview-launch')
  manualOverviewLaunchTokens.set(key, launchToken)
  subjectOverviewGenerating.value = true
  try {
    if (!await ensureOverviewRuntime() || !overviewGeneration) {
      return
    }
    if (
      manualOverviewLaunchTokens.get(key) !== launchToken
      || !isComponentMounted
      || subjectId.value !== launchSubjectId
      || authStore.loginGeneration !== loginGeneration
    ) {
      return
    }
    await runManualOverview({ kind: 'subject', id: launchSubjectId }, overviewGeneration.regenerateSubjectOverview(launchSubjectId, 'ALL'))
  } finally {
    if (manualOverviewLaunchTokens.get(key) === launchToken) {
      manualOverviewLaunchTokens.delete(key)
    }
    if (!manualOverviewHandles.has(key) && !manualOverviewLaunchTokens.has(key)) {
      subjectOverviewGenerating.value = false
    }
  }
}

// ===== Knowledge Blocks =====
type BlockReviewStateTag = 'learning' | 'due' | 'reviewing' | 'mastered'

const blockSearchQuery = ref('')
const blockReviewClockNow = ref(Date.now())
let blockReviewClockTimer: number | null = null

const refreshBlockReviewClock = () => {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
  blockReviewClockNow.value = Date.now()
}

const startBlockReviewClock = () => {
  blockReviewClockNow.value = Date.now()
  if (typeof window === 'undefined') return
  if (typeof window.addEventListener === 'function') {
    window.addEventListener('focus', refreshBlockReviewClock)
  }
  if (typeof window.setInterval === 'function' && blockReviewClockTimer === null) {
    blockReviewClockTimer = window.setInterval(refreshBlockReviewClock, 30_000)
  }
}

const stopBlockReviewClock = () => {
  if (typeof window === 'undefined') return
  if (typeof window.removeEventListener === 'function') {
    window.removeEventListener('focus', refreshBlockReviewClock)
  }
  if (blockReviewClockTimer !== null && typeof window.clearInterval === 'function') {
    window.clearInterval(blockReviewClockTimer)
    blockReviewClockTimer = null
  }
}

const subjectBlocks = computed(() => recentBlocks.value.filter(b => b.subjectId === subjectId.value))
const blockReviewStatesLoaded = computed(() => reviewStore.subjectStatesLoadedBySubjectId[subjectId.value] === true)
const blockReviewStateById = computed<Record<string, BlockReviewStateTag>>(() => {
  const result: Record<string, BlockReviewStateTag> = {}
  if (!blockReviewStatesLoaded.value) return result
  const stateMap = new Map(
    (reviewStore.subjectStatesBySubjectId[subjectId.value] ?? []).map((state) => [state.knowledgeBlockId, state]),
  )
  const nowMs = blockReviewClockNow.value
  for (const block of subjectBlocks.value) {
    const state = stateMap.get(block.id)
    if (!state || state.needsLearning) {
      result[block.id] = 'learning'
      continue
    }
    if (state.mastered) {
      result[block.id] = 'mastered'
      continue
    }
    if (state.pendingReviewId && state.pendingReviewRating && state.pendingReviewBaseline) {
      result[block.id] = 'due'
      continue
    }
    const dueAt = Date.parse(state.dueAt ?? '')
    result[block.id] = Number.isFinite(dueAt) && dueAt <= nowMs ? 'due' : 'reviewing'
  }
  return result
})

const blockReviewStateLabel = (tag: BlockReviewStateTag): string => {
  switch (tag) {
    case 'learning':
      return '待学习'
    case 'due':
      return '待复习'
    case 'reviewing':
      return '复习中'
    case 'mastered':
      return '已掌握'
  }
}

const filteredBlocks = computed(() => {
  const q = blockSearchQuery.value.trim().toLowerCase()
  const filtered = q
    ? subjectBlocks.value.filter(
        (block) =>
          Boolean(block.title?.toLowerCase().includes(q))
          || Boolean(block.content?.toLowerCase().includes(q)),
      )
    : subjectBlocks.value
  return [...filtered].sort((a, b) => {
    const ta = Date.parse(a.updatedAt || a.createdAt || a.time || '')
    const tb = Date.parse(b.updatedAt || b.createdAt || b.time || '')
    return (Number.isFinite(tb) ? tb : 0) - (Number.isFinite(ta) ? ta : 0)
  })
})

const initialReviewState = computed<'learning' | 'reviewing' | 'due' | 'mastered' | null>(() => {
  const raw = typeof route.query.reviewState === 'string' ? route.query.reviewState : ''
  if (raw === 'learning' || raw === 'reviewing' || raw === 'due' || raw === 'mastered') {
    return raw
  }
  return null
})

// ===== Register Files =====
const showRegisterModal = ref(false)
const registerForm = ref({ name: '', filePath: '', fileType: 'PDF', fileSize: 0, subjectId: '' })
const droppedFile = ref<File | null>(null)
const isOnboardingDragOver = ref(false)
const uploadProgress = ref(0)
const uploadStage = ref('')

const openRegisterModal = () => {
  registerForm.value = { name: '', filePath: '', fileType: 'PDF', fileSize: 0, subjectId: subjectId.value || '' }
  droppedFile.value = null
  uploadProgress.value = 0
  uploadStage.value = ''
  showRegisterModal.value = true
}

const handleOnboardingFileDrop = (event: DragEvent) => {
  isOnboardingDragOver.value = false
  const file = event.dataTransfer?.files?.[0]
  if (!file) return
  try {
    validateUploadFile(file)
  } catch (error) {
    ElMessage.warning(error instanceof Error ? error.message : '不支持该文件格式或超出大小限制')
    return
  }
  droppedFile.value = file
  registerForm.value = { name: file.name, filePath: '', fileType: 'PDF', fileSize: file.size, subjectId: subjectId.value || '' }
  uploadProgress.value = 0
  uploadStage.value = ''
  showRegisterModal.value = true
}

const isUploading = ref(false)
let uploadAttemptGeneration = 0

watch(() => authStore.loginGeneration, () => {
  uploadAttemptGeneration += 1
  isUploading.value = false
  uploadProgress.value = 0
  uploadStage.value = ''
  showRegisterModal.value = false
  droppedFile.value = null
}, { flush: 'sync' })

watch(showRegisterModal, (open) => {
  if (!open && !isUploading.value) {
    droppedFile.value = null
  }
})

const handleRegisterFile = async (data: { file: File; name: string; subjectId: string }) => {
  if (isUploading.value) return

  const currentFile = data.file
  const rawName = data.name
  const targetName = rawName.trim()
  const targetSubjectId = data.subjectId
  if (!currentFile || !targetName || !targetSubjectId) {
    if (!currentFile) ElMessage.warning('请先选择或拖拽文件')
    else if (!targetName) ElMessage.warning('请输入文件名称')
    else ElMessage.warning('请选择归档学科')
    return
  }

  try {
    validateUploadFile(currentFile)
  } catch {
    ElMessage.error('文件上传失败，请检查格式和大小')
    return
  }

  const loginGeneration = authStore.loginGeneration
  const userId = authStore.user?.id
  const serverDeviceId = authStore.serverDeviceId
  const attemptGen = ++uploadAttemptGeneration
  const isCurrentAuthScope = () => Boolean(
    userId
    && serverDeviceId
    && authStore.isAuthenticated
    && authStore.loginGeneration === loginGeneration
    && authStore.user?.id === userId
    && authStore.serverDeviceId === serverDeviceId,
  )
  const isCurrentUiScope = () => isComponentMounted && isCurrentAuthScope() && attemptGen === uploadAttemptGeneration
  if (!isCurrentUiScope()) return

  const cleanupOrphan = async (assetId: string | null) => {
    if (!assetId) return
    const scope = userId && serverDeviceId ? { userId, serverDeviceId } : undefined
    await assetStore.cleanupUnreferencedAsset?.(assetId, scope).catch(() => undefined)
  }

  let uploadedAssetId: string | null = null
  droppedFile.value = currentFile
  registerForm.value.name = rawName
  registerForm.value.subjectId = targetSubjectId
  isUploading.value = true
  uploadProgress.value = 0
  uploadStage.value = '准备上传'

  try {
    const asset = await assetStore.upload(currentFile, (percent, stage) => {
      if (!isCurrentUiScope()) return
      uploadProgress.value = percent < 100 ? Math.round(percent * 0.7) : 70 // uploadProgress.value = percent
      uploadStage.value = stage
    })
    uploadedAssetId = asset.id
    if (!isCurrentAuthScope()) {
      await cleanupOrphan(uploadedAssetId)
      return
    }
    if (isCurrentUiScope()) {
      uploadProgress.value = 75
      uploadStage.value = '正在关联学科资料...'
    }
    let newId: string
    try {
      newId = await sourceStore.createFileSource(
        targetSubjectId,
        targetName,
        asset.id,
        '[]',
        asset.sizeBytes,
      )
    } catch (error) {
      await cleanupOrphan(uploadedAssetId)
      throw error
    }
    if (!isCurrentUiScope()) return

    if (targetSubjectId === subjectId.value && !selectedFileId.value) {
      selectedFileId.value = newId
      if (centerView.value === 'overview') {
        centerView.value = 'preview'
        if (!isScopeLocked.value) {
          aiReferenceScope.value = 'AUTO'
          selectedAiSourceIds.value = [newId]
        }
      }
    }

    if (targetSubjectId === subjectId.value) {
      uploadProgress.value = 90
      uploadStage.value = '正在刷新资料列表...'
      await sourceStore.loadLocalSourceFiles(targetSubjectId)
      if (!isCurrentUiScope()) return
    }

    uploadProgress.value = 100
    uploadStage.value = '导入完成'
    await new Promise(resolve => setTimeout(resolve, 400))
    if (!isCurrentUiScope()) return

    showRegisterModal.value = false
    registerForm.value = { name: '', filePath: '', fileType: 'PDF', fileSize: 0, subjectId: '' }
    droppedFile.value = null
    ElNotification({ title: '已保存到本地', message: `${currentFile.name} 将在后台同步`, type: 'success', position: 'top-right' })
  } catch (e: unknown) {
    console.error(e)
    if (isCurrentUiScope()) {
      uploadProgress.value = 0
      uploadStage.value = ''
      ElNotification({ title: '录入失败', message: e instanceof Error && e.message ? e.message : '文件上传或创建失败，请重试', type: 'error', position: 'top-right' })
    }
  } finally {
    if (authStore.loginGeneration === loginGeneration && attemptGen === uploadAttemptGeneration) {
      isUploading.value = false
      if (!isCurrentUiScope()) {
        uploadProgress.value = 0
        uploadStage.value = ''
      }
    }
  }
}


// ===== Task Creation =====
const showTaskModal = ref(false)
const isSavingTask = ref(false)
const taskDraftTitle = ref('')
const taskDraftDesc = ref('')

const summarizeTaskTitle = (raw: string, fallback = '跟进学习任务') => {
  const firstLine = raw
    .split(/\r?\n/)
    .map((line) => line.replace(/^[#>*\-\d.\s`]+/, '').trim())
    .find(Boolean)
  if (!firstLine) return fallback
  return firstLine.length > 48 ? `${firstLine.slice(0, 48).trimEnd()}…` : firstLine
}

const openTaskModalWithDraft = (title: string, desc = '') => {
  taskDraftTitle.value = title.trim().slice(0, 80)
  taskDraftDesc.value = desc.trim().slice(0, 500)
  showTaskModal.value = true
}

const createTaskFromSelection = () => {
  const clean = selectedText.value.trim()
  if (!clean) return
  selectedText.value = ''
  selectionPosition.value = null
  openTaskModalWithDraft(summarizeTaskTitle(clean, '选中内容学习任务'), clean.slice(0, 400))
}

const createTaskFromAssistantReply = (content: string) => {
  const clean = content.trim()
  if (!clean) return
  openTaskModalWithDraft(summarizeTaskTitle(clean, 'AI 对话学习任务'), clean.slice(0, 400))
}

const handleAddTask = async (taskData: { name: string; duration: number; due?: string; dueAt?: string; desc?: string }) => {
  if (isSavingTask.value || !taskData.name.trim() || !activeSubject.value) return
  const s = activeSubject.value
  const targetSubjectId = s.id
  const loginGeneration = authStore.loginGeneration
  const description = taskData.desc?.trim() || taskDraftDesc.value.trim() || '从学科工作区'
  isSavingTask.value = true
  try {
    await taskStore.addTask({
      title: taskData.name.trim(),
      subject: s.name,
      description,
      durationMinutes: taskData.duration,
      status: 'pending',
      subjectId: s.id,
      dueAt: taskData.dueAt,
    })
    if (!isComponentMounted || subjectId.value !== targetSubjectId || authStore.loginGeneration !== loginGeneration) return
    showTaskModal.value = false
    taskDraftTitle.value = ''
    taskDraftDesc.value = ''
    ElNotification({ title: '已生成', type: 'success', position: 'top-right' })
  } catch (error) {
    if (error instanceof SyncScopeChangedError
      || !isComponentMounted || subjectId.value !== targetSubjectId || authStore.loginGeneration !== loginGeneration) {
      return
    }
    ElMessage.error(error instanceof Error ? error.message : '创建任务失败，请重试')
  } finally {
    isSavingTask.value = false
  }
}

// ===== AI Refine =====
const isRefiningAi = ref(false)
const aiRefiningText = ref('')

// ===== Block CRUD =====
const blockDialogVisible = ref(false)
const selectedBlockId = ref<string | null>(null)
const selectedBlock = computed(() => subjectBlocks.value.find((block) => block.id === selectedBlockId.value) ?? null)
const isEditMode = ref(false)
const isCreateMode = ref(false)
const blockEditBaseline = ref<KnowledgeBlockModel | null>(null)
const isSavingBlockEdit = ref(false)
const isResolvingBlockConflict = ref(false)
let blockEditSaveSeq = 0
let blockConflictResolveSeq = 0
const selectedBlockConflict = computed(() => selectedBlockId.value ? blockStore.knowledgeBlockConflicts[selectedBlockId.value] : undefined)
const blockEditError = ref('')
const blockEditWarning = computed(() => {
  const baseline = blockEditBaseline.value
  if (!baseline) return ''
  if (blockEditError.value) return blockEditError.value
  if (!selectedBlock.value) return '该知识块已从当前列表移除。草稿仍可复制。'
  if (selectedBlockConflict.value) return '上次更新未同步。请先处理冲突，当前草稿仍可复制。'
  if (selectedBlock.value.version !== baseline.version) return '知识块已更新。草稿仍可复制，查看最新版本后可重新编辑。'
  return ''
})
const isCreatingKnowledgeBlock = ref(false)

const handleBlockClick = (block: KnowledgeBlockModel) => {
  if (blockDialogVisible.value && isEditMode.value && !isCreateMode.value && selectedBlockId.value === block.id) return
  blockDialogMode.value = 'view'
  selectedBlockId.value = block.id
  blockDialogVisible.value = true
}
const openCreateDialog = () => {
  selectedBlockId.value = null
  blockDialogMode.value = 'create'
  blockDialogVisible.value = true
}
const blockDialogMode = computed<'view' | 'edit' | 'create'>({
  get: () => {
    if (isCreateMode.value) return 'create'
    if (isEditMode.value) return 'edit'
    return 'view'
  },
  set: (mode) => {
    if (mode === 'edit') {
      if (!selectedBlock.value || selectedBlockConflict.value) return
      blockEditBaseline.value = { ...selectedBlock.value }
    } else {
      blockEditBaseline.value = null
    }
    blockEditError.value = ''
    isCreateMode.value = mode === 'create'
    isEditMode.value = mode !== 'view'
  }
})

const reviewLatestBlock = () => {
  const block = selectedBlock.value
  if (!block || !blockEditBaseline.value || selectedBlockConflict.value) return
  blockEditBaseline.value = { ...block }
  blockEditError.value = ''
}

const handleSaveBlockFromDialog = async (data: {
  id?: string
  subjectId?: string
  subject: string
  title: string
  content: string
  source: string
}) => {
  if (!data.title.trim() || !data.content.trim()) {
    ElNotification({ title: '请填写标题与正文内容', type: 'warning', position: 'top-right' })
    return
  }
  if (isCreateMode.value) {
    const newId = await createKnowledgeBlock({
      subject: data.subject || activeSubject.value?.name || '',
      title: data.title,
      content: data.content,
      time: new Date().toLocaleString(),
      source: data.source,
      subjectId: data.subjectId || subjectId.value,
      sourceFileId: selectedSourceId.value || undefined
    })
    if (!newId) return
    selectedBlockId.value = newId
    ElNotification({ title: '已录入', type: 'success', position: 'top-right' })
    closeBlockDialog()
    return
  }

  const baseline = blockEditBaseline.value
  if (!baseline || data.id !== baseline.id || isSavingBlockEdit.value || blockEditWarning.value) return
  const isCurrent = captureKnowledgeBlockScope()
  const saveSeq = ++blockEditSaveSeq
  isSavingBlockEdit.value = true
  try {
    await blockStore.updateBlock({
      ...baseline,
      title: data.title,
      content: data.content,
    })
    if (!isCurrent()) return
    closeBlockDialog()
    ElNotification({ title: '已在本机保存，等待同步', type: 'success', position: 'top-right' })
  } catch (error) {
    if (!isCurrent()) return
    if (error instanceof LocalConflictError) {
      blockEditError.value = error.blockedByMutation
        ? '此知识块的同步冲突需要处理。当前草稿仍可复制。'
        : error.resource && error.resource.deletedAt === null
          ? '知识块已更新。草稿仍可复制，查看最新版本后可重新编辑。'
          : '该知识块已从当前列表移除。草稿仍可复制。'
      await blockStore.loadLocalBlocks(baseline.subjectId).catch(() => undefined)
      return
    }
    ElNotification({ title: '保存失败，草稿已保留', type: 'error', position: 'top-right' })
  } finally {
    if (saveSeq === blockEditSaveSeq) isSavingBlockEdit.value = false
  }
}

const closeBlockDialog = () => {
  blockDialogVisible.value = false
  blockDialogMode.value = 'view'
}

watch([selectedBlock, blockDialogMode], ([block, mode]) => {
  if (blockDialogVisible.value && mode === 'view' && !block) closeBlockDialog()
})

watch([subjectId, () => authStore.loginGeneration], () => {
  closeBlockDialog()
  selectedBlockId.value = null
  blockEditSaveSeq += 1
  blockConflictResolveSeq += 1
  isSavingBlockEdit.value = false
  isResolvingBlockConflict.value = false
}, { flush: 'sync' })

const captureKnowledgeBlockScope = () => {
  const targetSubjectId = subjectId.value
  const loginGeneration = authStore.loginGeneration
  const generation = currentSubjectSwitchGen
  return () => isComponentMounted && subjectId.value === targetSubjectId
    && authStore.loginGeneration === loginGeneration && currentSubjectSwitchGen === generation
}

const handleResolveBlockConflict = async (action: 'REMOTE' | 'RETRY') => {
  const conflict = selectedBlockConflict.value
  if (!conflict || isResolvingBlockConflict.value || isEditMode.value) return
  const isCurrent = captureKnowledgeBlockScope()
  const resolveSeq = ++blockConflictResolveSeq
  isResolvingBlockConflict.value = true
  try {
    await blockStore.resolveBlockConflict(conflict, action)
    if (!isCurrent()) return
    ElNotification({
      title: action === 'REMOTE' ? '已采用云端版本' : '已在本机保存，等待同步',
      type: 'success',
      position: 'top-right',
    })
  } catch (error) {
    if (!isCurrent()) return
    ElNotification({ title: '未能处理同步冲突', message: error instanceof Error ? error.message : undefined, type: 'warning', position: 'top-right' })
  } finally {
    if (resolveSeq === blockConflictResolveSeq) isResolvingBlockConflict.value = false
  }
}

const handleDeleteBlock = async (id: string, version: number) => {
  if (!id) return
  const isCurrent = captureKnowledgeBlockScope()
  try {
    await blockStore.removeBlock(id, version)
  } catch (error) {
    if (!isCurrent()) return
    let title = '删除失败，请重试'
    if (error instanceof LocalConflictError) {
      title = '知识块已更新，请查看最新内容后再删除'
      if (error.blockedByMutation) title = '知识块正在同步或有待处理的同步问题'
      else if (!error.resource || error.resource.deletedAt) title = '该知识块已删除'
    }
    ElNotification({ title, type: 'warning', position: 'top-right' })
    return
  }
  if (!isCurrent()) return
  if (selectedBlockId.value === id) selectedBlockId.value = null
  closeBlockDialog()
  ElNotification({ title: '已在本机删除，等待同步', type: 'success', position: 'top-right' })
}
const handleCopyBlockContent = (c: string) => {
  if (!c) return
  void copyTextSafely(c).then((copied) => {
    if (copied) ElNotification({ title: '已复制', type: 'success', position: 'top-right', duration: 2000 })
  })
}
const copiedBlockId = ref<string | null>(null)
let copyTimeout: ReturnType<typeof setTimeout> | null = null

const handleCopyCardContent = (block: KnowledgeBlockModel) => {
  const text = block.content || ''
  if (!text) return
  void copyTextSafely(text).then((copied) => {
    if (!copied || !isComponentMounted) return
    copiedBlockId.value = block.id
    if (copyTimeout) clearTimeout(copyTimeout)
    copyTimeout = setTimeout(() => {
      copyTimeout = null
      copiedBlockId.value = null
    }, 1500)
    ElMessage.success('已复制知识内容')
  })
}
const handleDeleteBlockCard = async (id: string, version: number) => {
  const isCurrent = captureKnowledgeBlockScope()
  try {
    await ElMessageBox.confirm('确定删除该知识块吗？', '删除提示', {
      confirmButtonText: '确定',
      cancelButtonText: '取消',
      type: 'warning',
    })
  } catch {
    return
  }
  if (!isCurrent()) return
  await handleDeleteBlock(id, version)
}
interface PresetQuestionItem {
  label: Message
  hint: Message
  prompt: string
}

const presetQuestions: PresetQuestionItem[] = [
  { label: messages.presetKeyPoints, hint: messages.presetKeyPointsHint, prompt: '总结当前文件的核心要点与关键脉络' },
  { label: messages.presetConcepts, hint: messages.presetConceptsHint, prompt: '查找并梳理本章的核心概念与权威解释' },
  { label: messages.presetQuiz, hint: messages.presetQuizHint, prompt: '针对当前内容生成 3 道自测题以巩固记忆' }
]

const sendPreset = (q: string) => {
  if (!canSendWorkspaceChat.value) return
  chatInput.value = q
  sendChat()
}



// ===== AI Chat (Right Panel) =====
interface ChatMsg {
  id: string
  role: 'user' | 'assistant'
  status?: import('@/store/useChatStore').ChatMessage['status']
  content: string
  parts: import('@/types/chatContent').ChatContentPart[]
  reasoningText?: string
  tools?: readonly ChatToolActivity[]
  processTimeline?: readonly ChatProcessTimelineItem[]
  quoteText?: string
  citations?: ChatCitationView[]
  runId?: string
  attemptId?: string
}
const isStreamSettling = ref(false)
const settlingAssistantMessageId = ref<string | null>(null)
let lastAssistantIdBeforeStream: string | null = null
const isActiveProcessDraining = ref(false)
const isActiveRendererDraining = ref(false)
let settleTimerDone = true
let streamSettleTimer: ReturnType<typeof setTimeout> | null = null
let thinkingFallbackTimer: ReturnType<typeof setTimeout> | null = null
const isAiStreaming = computed(() => storedChatStreaming.value)
const isAiDisplayStreaming = computed(() => storedChatStreaming.value || isStreamSettling.value)

function findSettlingAssistantMessage() {
  const id = settlingAssistantMessageId.value
  if (!id) return null
  return storedChatMessages.value.find((m) => m.id === id && m.role === 'ASSISTANT') ?? null
}

function clearThinkingFallbackTimer() {
  if (thinkingFallbackTimer) {
    clearTimeout(thinkingFallbackTimer)
    thinkingFallbackTimer = null
  }
}

function restartSettleTimer(delayMs = 450) {
  settleTimerDone = false
  if (streamSettleTimer) {
    clearTimeout(streamSettleTimer)
  }
  streamSettleTimer = setTimeout(() => {
    settleTimerDone = true
    streamSettleTimer = null
    maybeFinishStreamSettling()
  }, delayMs)
}

function maybeFinishStreamSettling() {
  if (canFinishStreamSettling({
    streaming: isAiStreaming.value,
    settleTimerDone,
    processDraining: isActiveProcessDraining.value,
    rendererDraining: isActiveRendererDraining.value,
  })) {
    isStreamSettling.value = false
    settlingAssistantMessageId.value = null
  }
}

function handleProcessDrainChange(draining: boolean) {
  isActiveProcessDraining.value = draining
  if (!draining) {
    if (!isAiStreaming.value && isStreamSettling.value) {
      // 思考尾段在流结束后才排空收起，重新给收起动效留出 450ms，避免气泡骤然切换到历史态
      restartSettleTimer(450)
      return
    }
    maybeFinishStreamSettling()
  }
}

function handleRendererDrainChange(draining: boolean) {
  isActiveRendererDraining.value = draining
  if (!draining) {
    maybeFinishStreamSettling()
  }
}

const chatMessages = computed<ChatMsg[]>(() => {
  let list = storedChatMessages.value.filter(
    (message) => (message.role === 'USER' || message.role === 'ASSISTANT') && !(message.role === 'ASSISTANT' && message.status === 'PENDING')
  )
  if (isStreamSettling.value && settlingAssistantMessageId.value) {
    // 思考链收起动效缓冲期内，刚完成的助手消息仍在活跃流气泡内执行收回动效，暂不在历史列表并存展示
    list = list.filter((m) => m.id !== settlingAssistantMessageId.value)
  }
  return list.map((message) => ({
    id: message.id,
    role: message.role === 'USER' ? 'user' : 'assistant',
    status: message.status,
    content: message.content,
    parts: message.parts,
    reasoningText: message.reasoningText,
    tools: message.tools,
    processTimeline: message.processTimeline,
    quoteText: message.requestOptions?.selectionText,
    citations: message.citations ?? [],
    runId: message.runId,
    attemptId: message.attemptId,
  }))
})
const pendingChatMessage = computed(() => storedPendingMessage.value)
const chatInput = ref('')
const streamingContent = computed(() => storedStreamingContent.value)
const streamingReasoning = computed(() => {
  if (!isAiDisplayStreaming.value) return ''
  if (storedStreamingReasoning.value) return storedStreamingReasoning.value
  // 仅在真实流已结束但处于 450ms 收起动效缓冲期时，才回退显示本轮完成的助手消息以保持平滑过渡
  if (isStreamSettling.value && !isAiStreaming.value) {
    return findSettlingAssistantMessage()?.reasoningText || ''
  }
  return ''
})
const streamingParts = computed(() => {
  if (!isAiDisplayStreaming.value) return []
  if (storedStreamingParts.value && storedStreamingParts.value.length > 0) {
    return storedStreamingParts.value
  }
  // 仅在真实流已结束但处于 450ms 收起动效缓冲期时，才回退显示本轮完成的助手消息以保持平滑过渡
  if (isStreamSettling.value && !isAiStreaming.value) {
    return findSettlingAssistantMessage()?.parts || []
  }
  return []
})
const streamingTools = computed(() => {
  if (!isAiDisplayStreaming.value) return []
  if (storedStreamingTools.value && storedStreamingTools.value.length > 0) {
    return storedStreamingTools.value
  }
  // 仅在真实流已结束但处于 450ms 收起动效缓冲期时，才回退显示本轮完成的助手消息以保持平滑过渡
  if (isStreamSettling.value && !isAiStreaming.value) {
    return findSettlingAssistantMessage()?.tools || []
  }
  return []
})
const streamingProcessTimeline = computed(() => {
  if (!isAiDisplayStreaming.value) return []
  if (storedStreamingProcessTimeline.value && storedStreamingProcessTimeline.value.length > 0) {
    return storedStreamingProcessTimeline.value
  }
  if (isStreamSettling.value && !isAiStreaming.value) {
    return findSettlingAssistantMessage()?.processTimeline || []
  }
  return []
})
const isThinkingComplete = ref(true)

function handleThinkingComplete() {
  clearThinkingFallbackTimer()
  isThinkingComplete.value = true
}
const chatScrollRef = ref<HTMLElement | null>(null)
const chatInputRef = ref<HTMLTextAreaElement | null>(null)
const showProcessingRequired = computed(() => {
  const bound = typeof boundScope !== 'undefined' ? boundScope.value : null
  const sourceIds = bound
    ? (bound.retrievalMode === 'AUTO'
        ? (bound.currentSourceId ? [bound.currentSourceId] : [])
        : bound.retrievalMode === 'SELECTED_SOURCES'
          ? (bound.sourceIds || [])
          : [])
    : (aiReferenceScope.value === 'AUTO'
        ? (selectedFileId.value ? [selectedFileId.value] : [])
        : aiReferenceScope.value === 'SELECTED_SOURCES'
          ? selectedAiSourceIds.value
          : [])
  return sourceIds.some((sourceId) => {
    const file = activeSourceFiles.value.find((item) => item.id === sourceId)
    return Boolean(file && (file.ingestionStatus !== 'READY'
      || documentProcessingStore.jobs.some((job) => job.sourceId === sourceId && job.phase !== 'READY')))
  })
})
const showFileMenu = ref(false)
const showModelMenu = showFileMenu

const scopedChatSourceIds = computed<string[]>(() => {
  const bound = boundScope.value
  if (bound) {
    if (bound.retrievalMode === 'AUTO') return bound.currentSourceId ? [bound.currentSourceId] : []
    if (bound.retrievalMode === 'SELECTED_SOURCES') return bound.sourceIds || []
    return []
  }
  if (aiReferenceScope.value === 'AUTO') return selectedFileId.value ? [selectedFileId.value] : []
  if (aiReferenceScope.value === 'SELECTED_SOURCES') return selectedAiSourceIds.value
  return []
})

const hasDeletedBoundSource = computed(() =>
  scopedChatSourceIds.value.some((sourceId) => !activeSourceFiles.value.some((item) => item.id === sourceId)),
)

const blockingProcessingFile = computed<SourceFileModel | null>(() => {
  for (const sourceId of scopedChatSourceIds.value) {
    const file = activeSourceFiles.value.find((item) => item.id === sourceId)
    if (!file) continue
    const hasPendingJob = documentProcessingStore.jobs.some((job) => job.sourceId === sourceId && job.phase !== 'READY')
    if (file.ingestionStatus !== 'READY' || hasPendingJob) return file
  }
  return null
})

const guardWorkspaceChatSourcesReady = (): boolean => {
  if (hasDeletedBoundSource.value) {
    ElNotification({
      title: '参考资料已移除',
      message: '当前对话关联的参考资料已被删除，请开启新对话后再继续提问。',
      type: 'warning',
      position: 'top-right',
    })
    return false
  }
  if (showProcessingRequired.value) {
    showNotReadyDialog.value = true
    return false
  }
  return true
}

const notifyScopeLocked = () => {
  ElNotification({
    title: '参考范围已固定',
    message: '当前对话已固定参考资料范围，如需更换请点击右上角刷新按钮开启新对话重选。',
    type: 'info',
    position: 'top-right',
  })
}

const handleScopeSwitchClick = () => {
  if (isAiDisplayStreaming.value) {
    return
  }
  if (isScopeLocked.value) {
    notifyScopeLocked()
    return
  }
  showModelMenu.value = !showModelMenu.value
}

watch([isScopeLocked, isAiDisplayStreaming], ([locked, streaming]) => {
  if (locked || streaming) {
    showModelMenu.value = false
  }
})

type AiReferenceScope = 'AUTO' | 'SELECTED_SOURCES' | 'SUBJECT'
const MAX_AI_REFERENCE_SOURCES = 100
const aiReferenceScope = ref<AiReferenceScope>('SUBJECT')
const selectedAiSourceIds = ref<string[]>([])

const addAiReferenceSourceWithinLimit = (selected: Set<string>, sourceId: string) => {
  if (selected.has(sourceId)) return true
  if (selected.size >= MAX_AI_REFERENCE_SOURCES) {
    ElNotification({
      title: '参考资料数量已达上限',
      message: '最多引用 100 份资料（包含当前文件），请先取消选择其他资料。',
      type: 'warning',
      position: 'top-right',
    })
    return false
  }
  selected.add(sourceId)
  return true
}

watch(
  selectedFileId,
  (newId) => {
    if (typeof isScopeLocked !== 'undefined' && isScopeLocked.value) return
    const current = activeSourceFiles.value.find((file) => file.id === newId)
    if (aiReferenceScope.value === 'AUTO') {
      selectedAiSourceIds.value = newId ? [newId] : []
      if (!newId) aiReferenceScope.value = 'SUBJECT'
    } else if (aiReferenceScope.value === 'SELECTED_SOURCES' && newId) {
      if (current?.ingestionStatus === 'READY' && !selectedAiSourceIds.value.includes(newId)) {
        const selected = new Set(selectedAiSourceIds.value)
        if (addAiReferenceSourceWithinLimit(selected, newId)) {
          selectedAiSourceIds.value = [...selected]
        }
      }
    }
  },
  { immediate: true }
)

watch(
  [activeSourceFiles, subjectId],
  () => {
    if (typeof isScopeLocked !== 'undefined' && isScopeLocked.value) return
    if (aiReferenceScope.value !== 'SELECTED_SOURCES') return
    const selected = selectedAiSourceIds.value.filter((id) =>
      activeSourceFiles.value.some((file) => file.id === id && file.subjectId === subjectId.value))
    if (selected.length === selectedAiSourceIds.value.length) return
    selectedAiSourceIds.value = selected
    const current = activeSourceFiles.value.find((file) =>
      file.id === selectedFileId.value && file.subjectId === subjectId.value)
    if (selected.length === 0 || (selected.length === 1 && selected[0] === current?.id)) {
      aiReferenceScope.value = current ? 'AUTO' : 'SUBJECT'
      selectedAiSourceIds.value = current ? [current.id] : []
    }
  },
  { deep: true }
)

const isAllAiSourcesSelected = computed(() => {
  const bound = typeof boundScope !== 'undefined' ? boundScope.value : null
  if (bound) {
    return bound.retrievalMode === 'SUBJECT'
  }
  return aiReferenceScope.value === 'SUBJECT'
})

const readyAiSourceCount = computed(() =>
  activeSourceFiles.value.filter((file) => file.subjectId === subjectId.value && file.ingestionStatus === 'READY').length,
)

const isAiSourceSelected = (id: string) => {
  const bound = typeof boundScope !== 'undefined' ? boundScope.value : null
  if (bound) {
    if (bound.retrievalMode === 'SUBJECT') {
      return activeSourceFiles.value.some((file) =>
        file.id === id && file.subjectId === subjectId.value && file.ingestionStatus === 'READY')
    }
    if (bound.retrievalMode === 'AUTO') {
      return bound.currentSourceId === id
    }
    return (bound.sourceIds || []).includes(id)
  }

  if (aiReferenceScope.value === 'SUBJECT') {
    return activeSourceFiles.value.some((file) =>
      file.id === id && file.subjectId === subjectId.value && file.ingestionStatus === 'READY')
  }
  return selectedAiSourceIds.value.includes(id)
}

const aiSourceSelectedCount = computed(() => {
  const bound = typeof boundScope !== 'undefined' ? boundScope.value : null
  if (bound) {
    if (bound.retrievalMode === 'SUBJECT') {
      return activeSourceFiles.value.filter((file) =>
        file.subjectId === subjectId.value && file.ingestionStatus === 'READY').length
    }
    if (bound.retrievalMode === 'AUTO') {
      return bound.currentSourceId && activeSourceFiles.value.some((file) =>
        file.id === bound.currentSourceId && file.subjectId === subjectId.value && file.ingestionStatus === 'READY')
        ? 1
        : 0
    }
    return new Set((bound.sourceIds || []).filter((id) =>
      activeSourceFiles.value.some((file) =>
        file.id === id && file.subjectId === subjectId.value && file.ingestionStatus === 'READY'))).size
  }
  if (aiReferenceScope.value === 'SUBJECT') {
    return activeSourceFiles.value.filter((file) =>
      file.subjectId === subjectId.value && file.ingestionStatus === 'READY').length
  }
  if (aiReferenceScope.value === 'AUTO') {
    const currentId = selectedFile.value?.id
    return currentId && activeSourceFiles.value.some((file) =>
      file.id === currentId && file.subjectId === subjectId.value && file.ingestionStatus === 'READY')
      ? 1
      : 0
  }
  return new Set(selectedAiSourceIds.value.filter((id) =>
    activeSourceFiles.value.some((file) =>
      file.id === id && file.subjectId === subjectId.value && file.ingestionStatus === 'READY'))).size
})

const toggleAiSource = (id: string) => {
  if (typeof isScopeLocked !== 'undefined' && isScopeLocked.value) {
    if (typeof notifyScopeLocked === 'function') notifyScopeLocked()
    return
  }
  const file = activeSourceFiles.value.find((item) => item.id === id)
  if (!file || file.ingestionStatus !== 'READY') return
  if (id === selectedFileId.value) {
    selectCurrentAiSource()
    return
  }

  const selected = new Set(aiReferenceScope.value === 'SELECTED_SOURCES'
    ? selectedAiSourceIds.value
    : [])
  const current = activeSourceFiles.value.find((item) => item.id === selectedFileId.value)
  if (selected.has(id)) {
    selected.delete(id)
    if (current?.ingestionStatus === 'READY' && !addAiReferenceSourceWithinLimit(selected, current.id)) return
  } else {
    if (current?.ingestionStatus === 'READY' && !addAiReferenceSourceWithinLimit(selected, current.id)) return
    if (!addAiReferenceSourceWithinLimit(selected, id)) return
  }

  selectedAiSourceIds.value = [...selected]
  aiReferenceScope.value = selected.size === 0
    ? (current ? 'AUTO' : 'SUBJECT')
    : selected.size === 1 && selected.has(selectedFileId.value || '')
      ? 'AUTO'
      : 'SELECTED_SOURCES'
  if (aiReferenceScope.value === 'AUTO' && current) {
    selectedAiSourceIds.value = [current.id]
  } else if (aiReferenceScope.value === 'SUBJECT') {
    selectedAiSourceIds.value = []
  }
}

const selectCurrentAiSource = () => {
  if (typeof isScopeLocked !== 'undefined' && isScopeLocked.value) {
    if (typeof notifyScopeLocked === 'function') notifyScopeLocked()
    return
  }
  const current = activeSourceFiles.value.find((file) => file.id === selectedFileId.value)
  if (current) {
    aiReferenceScope.value = 'AUTO'
    selectedAiSourceIds.value = [current.id]
  } else {
    aiReferenceScope.value = 'SUBJECT'
    selectedAiSourceIds.value = []
  }
}


watch(
  [() => chatStore.activeSession?.id, () => chatStore.activeSession?.chatScopeState, () => chatStore.activeSession?.chatScope],
  ([, scopeState, scope]) => {
    if (scopeState === 'BOUND' && scope) {
      if (scope.retrievalMode === 'SUBJECT') {
        aiReferenceScope.value = 'SUBJECT'
        selectedAiSourceIds.value = []
      } else if (scope.retrievalMode === 'AUTO') {
        aiReferenceScope.value = 'AUTO'
        selectedAiSourceIds.value = scope.currentSourceId ? [scope.currentSourceId] : []
      } else if (scope.retrievalMode === 'SELECTED_SOURCES') {
        aiReferenceScope.value = 'SELECTED_SOURCES'
        selectedAiSourceIds.value = [...(scope.sourceIds || [])]
      }
    } else if (scopeState === 'UNBOUND' || !scopeState) {
      if (selectedFileId.value) {
        aiReferenceScope.value = 'AUTO'
        selectedAiSourceIds.value = [selectedFileId.value]
      } else {
        aiReferenceScope.value = 'SUBJECT'
        selectedAiSourceIds.value = []
      }
    }
  },
  { immediate: true }
)

const selectAllAiSources = () => {
  if (typeof isScopeLocked !== 'undefined' && isScopeLocked.value) {
    if (typeof notifyScopeLocked === 'function') notifyScopeLocked()
    return
  }
  aiReferenceScope.value = 'SUBJECT'
  selectedAiSourceIds.value = []
}

const aiChatReferenceOptions = () => {
  const bound = typeof boundScope !== 'undefined' ? boundScope.value : null
  if (bound) {
    if (bound.retrievalMode === 'SUBJECT') {
      return { subjectId: bound.subjectId || subjectId.value, retrievalMode: 'SUBJECT' as const }
    }
    if (bound.retrievalMode === 'AUTO') {
      return {
        subjectId: bound.subjectId || subjectId.value,
        sourceId: bound.currentSourceId || undefined,
        retrievalMode: 'AUTO' as const,
      }
    }
    return {
      subjectId: bound.subjectId || subjectId.value,
      sourceIds: bound.sourceIds?.length ? [...bound.sourceIds] : undefined,
      retrievalMode: 'SELECTED_SOURCES' as const,
    }
  }

  const current = activeSourceFiles.value.find((file) =>
    file.id === selectedFileId.value && file.subjectId === subjectId.value && file.ingestionStatus === 'READY')
  if (aiReferenceScope.value === 'SUBJECT') {
    return { subjectId: subjectId.value, retrievalMode: 'SUBJECT' as const }
  }
  if (aiReferenceScope.value === 'AUTO') {
    return {
      subjectId: subjectId.value,
      sourceId: current?.id,
      retrievalMode: current ? ('AUTO' as const) : ('SUBJECT' as const),
    }
  }

  const sourceIds = [...new Set(selectedAiSourceIds.value.filter((id) =>
    activeSourceFiles.value.some((file) =>
      file.id === id && file.subjectId === subjectId.value && file.ingestionStatus === 'READY')))]
  if (sourceIds.length === 1 && sourceIds[0] === current?.id) {
    return { subjectId: subjectId.value, sourceId: current.id, retrievalMode: 'AUTO' as const }
  }
  return {
    subjectId: subjectId.value,
    sourceIds: sourceIds.length ? sourceIds : undefined,
    sourceId: !sourceIds.length && current ? current.id : undefined,
    retrievalMode: sourceIds.length ? 'SELECTED_SOURCES' as const : (current ? 'AUTO' as const : 'SUBJECT' as const),
  }
}

const aiSourceSummaryText = computed(() => {
  const bound = typeof boundScope !== 'undefined' ? boundScope.value : null
  if (bound) {
    if (bound.retrievalMode === 'SUBJECT') return t(messages.allMaterials)
    if (bound.retrievalMode === 'AUTO') {
      const boundFile = activeSourceFiles.value.find(f => f.id === bound.currentSourceId)
      return boundFile?.name || t(messages.currentFile)
    }
    const rawIds = [...new Set(bound.sourceIds || [])]
    const readyIds = rawIds.filter(id => activeSourceFiles.value.some(f => f.id === id && f.ingestionStatus === 'READY'))
    const effectiveIds = readyIds.length > 0 ? readyIds : rawIds
    if (effectiveIds.length === 1) {
      const file = activeSourceFiles.value.find(f => f.id === effectiveIds[0])
      return file?.name || t(messages.oneReference)
    }
    return t(messages.referenceCount, { count: effectiveIds.length })
  }

  if (aiReferenceScope.value === 'SUBJECT') return t(messages.allMaterials)
  if (aiReferenceScope.value === 'AUTO') return selectedFile.value?.name || t(messages.currentFile)
  const rawIds = [...new Set(selectedAiSourceIds.value)]
  const readyIds = rawIds.filter(id => activeSourceFiles.value.some(f => f.id === id && f.ingestionStatus === 'READY'))
  const effectiveIds = readyIds.length > 0 ? readyIds : rawIds
  if (effectiveIds.length === 1) {
    const file = activeSourceFiles.value.find(f => f.id === effectiveIds[0])
    return file?.name || t(messages.oneReference)
  }
  return t(messages.referenceCount, { count: effectiveIds.length })
})

const aiSourceSummaryTitle = computed(() => {
  const bound = typeof boundScope !== 'undefined' ? boundScope.value : null
  if (bound) {
    if (bound.retrievalMode === 'SUBJECT') {
      const count = activeSourceFiles.value.filter((file) =>
        file.subjectId === subjectId.value && file.ingestionStatus === 'READY').length
      return t(messages.allReferencesCount, { count })
    }
    if (bound.retrievalMode === 'AUTO') {
      const boundFile = activeSourceFiles.value.find(f => f.id === bound.currentSourceId)
      return t(messages.currentReference, { name: boundFile?.name || t(messages.currentFile) })
    }
    const rawIds = [...new Set(bound.sourceIds || [])]
    const readyIds = rawIds.filter(id => activeSourceFiles.value.some(f => f.id === id && f.ingestionStatus === 'READY'))
    const effectiveIds = readyIds.length > 0 ? readyIds : rawIds
    if (effectiveIds.length === 1) {
      const file = activeSourceFiles.value.find(f => f.id === effectiveIds[0])
      return t(messages.currentReference, { name: file?.name || t(messages.oneReference) })
    }
    const names = effectiveIds
      .map(id => activeSourceFiles.value.find(f => f.id === id)?.name)
      .filter(Boolean)
      .join(locale.value === 'en' ? ', ' : '、')
    return t(messages.currentReferenceList, { count: effectiveIds.length, names })
  }

  if (aiReferenceScope.value === 'SUBJECT') {
    const count = activeSourceFiles.value.filter((file) =>
      file.subjectId === subjectId.value && file.ingestionStatus === 'READY').length
    return t(messages.allReferencesCount, { count })
  }
  if (aiReferenceScope.value === 'AUTO') return t(messages.currentReference, { name: selectedFile.value?.name || t(messages.currentFile) })
  const rawIds = [...new Set(selectedAiSourceIds.value)]
  const readyIds = rawIds.filter(id => activeSourceFiles.value.some(f => f.id === id && f.ingestionStatus === 'READY'))
  const effectiveIds = readyIds.length > 0 ? readyIds : rawIds
  if (effectiveIds.length === 1) {
    const file = activeSourceFiles.value.find(f => f.id === effectiveIds[0])
    return t(messages.currentReference, { name: file?.name || t(messages.oneReference) })
  }
  const names = effectiveIds
    .map(id => activeSourceFiles.value.find(f => f.id === id)?.name)
    .filter(Boolean)
    .join(locale.value === 'en' ? ', ' : '、')
  return t(messages.currentReferenceList, { count: effectiveIds.length, names })
})

const isChatComposing = ref(false)
let lastChatCompositionEndTime = 0

const handleCompositionStart = () => {
  isChatComposing.value = true
}

const handleCompositionEnd = () => {
  isChatComposing.value = false
  lastChatCompositionEndTime = Date.now()
}

const handleChatKeydown = (e: KeyboardEvent) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    if (isChatComposing.value || e.isComposing || Date.now() - lastChatCompositionEndTime < 200) {
      return
    }
    e.preventDefault()
    sendChat()
  }
}

const autoResizeInput = () => {
  const el = chatInputRef.value
  if (!el) return
  if (!chatInput.value?.trim() && !el.value?.trim()) {
    el.style.height = '36px'
    return
  }
  el.style.height = '36px'
  el.style.height = Math.min(el.scrollHeight, 36 * 6) + 'px'
}

watch(chatInput, (val) => {
  if (!val || !val.trim()) {
    nextTick(() => {
      if (chatInputRef.value) {
        chatInputRef.value.style.height = '36px'
      }
    })
  }
})

const isAutoScrollLocked = ref(false)
let touchStartY = 0
let prevChatScrollTop = 0
let isProgrammaticScroll = false
let userScrolledUpIntent = false
let programmaticScrollFrame: number | null = null

const cancelProgrammaticScrollFrame = () => {
  if (programmaticScrollFrame !== null && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(programmaticScrollFrame)
    programmaticScrollFrame = null
  }
  isProgrammaticScroll = false
}

const handleTouchStart = (e: TouchEvent) => {
  if (e.touches[0]) {
    touchStartY = e.touches[0].clientY
    userScrolledUpIntent = false
  }
}

const handleTouchMove = (e: TouchEvent) => {
  if (e.touches[0] && e.touches[0].clientY > touchStartY + 12) {
    userScrolledUpIntent = true
    cancelProgrammaticScrollFrame()
    isAutoScrollLocked.value = true
  }
}

const handleChatWheel = (e: WheelEvent) => {
  if (e.deltaY < 0) {
    // 物理滚轮向上：意图查阅上方内容，立即解除编程式滚动护栏并保持锁定
    userScrolledUpIntent = true
    cancelProgrammaticScrollFrame()
    isAutoScrollLocked.value = true
  } else if (e.deltaY > 0) {
    userScrolledUpIntent = false
    if (isNearBottom()) {
      isAutoScrollLocked.value = false
    }
  }
}

const handleChatScroll = () => {
  const el = chatScrollRef.value
  if (!el) return
  const nextState = evaluatePcScrollEvent(
    { locked: isAutoScrollLocked.value, prevScrollTop: prevChatScrollTop },
    {
      scrollTop: el.scrollTop,
      scrollHeight: el.scrollHeight,
      clientHeight: el.clientHeight,
      userPullUpActive: userScrolledUpIntent,
    },
    isProgrammaticScroll,
  )
  isAutoScrollLocked.value = nextState.locked
  prevChatScrollTop = nextState.prevScrollTop
  if (!nextState.locked) {
    userScrolledUpIntent = false
  }
}

const handleChatContainerScroll = () => {
  handleChatScroll()
  updateSelectionPosition('chat')
}

const resumeAutoScroll = () => {
  userScrolledUpIntent = false
  isAutoScrollLocked.value = false
  scrollChatToBottom()
}

const scrollChatToBottom = () => {
  nextTick(() => {
    const el = chatScrollRef.value
    if (!el) return
    if (programmaticScrollFrame !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(programmaticScrollFrame)
      programmaticScrollFrame = null
    }
    isProgrammaticScroll = true
    el.scrollTop = el.scrollHeight
    prevChatScrollTop = el.scrollTop
    if (typeof requestAnimationFrame === 'function') {
      programmaticScrollFrame = requestAnimationFrame(() => {
        programmaticScrollFrame = null
        isProgrammaticScroll = false
      })
    } else {
      setTimeout(() => {
        isProgrammaticScroll = false
      }, 0)
    }
  })
}

const isNearBottom = () => {
  if (!chatScrollRef.value) return true
  const { scrollTop, scrollHeight, clientHeight } = chatScrollRef.value
  return isPcNearBottom({ scrollTop, scrollHeight, clientHeight })
}

const autoScrollChatIfNeeded = () => {
  if (shouldPcAutoScroll(isAutoScrollLocked.value)) {
    scrollChatToBottom()
  }
}

const handleRendererProgress = () => {
  if (isAiDisplayStreaming.value) {
    autoScrollChatIfNeeded()
  }
}

watch([streamingContent, streamingReasoning, () => streamingParts.value.length], () => {
  if (isAiStreaming.value && shouldPcAutoScroll(isAutoScrollLocked.value)) {
    autoScrollChatIfNeeded()
  }
})

function scheduleThinkingFallback() {
  if (thinkingFallbackTimer || isThinkingComplete.value) return
  thinkingFallbackTimer = setTimeout(() => {
    thinkingFallbackTimer = null
    isThinkingComplete.value = true
  }, 1500)
}

watch(isAiStreaming, (streaming, oldVal) => {
  if (oldVal && !streaming) {
    const visible = storedChatMessages.value.filter(
      (message) => (message.role === 'USER' || message.role === 'ASSISTANT') && !(message.role === 'ASSISTANT' && message.status === 'PENDING'),
    )
    const tail = visible[visible.length - 1]
    const hasSettlingOutput = Boolean(
      tail
      && tail.role === 'ASSISTANT'
      && tail.id !== lastAssistantIdBeforeStream
      && (tail.content || tail.parts.length > 0 || tail.reasoningText || (tail.tools && tail.tools.length > 0)),
    )
    if (!hasSettlingOutput || !tail) {
      if (streamSettleTimer) {
        clearTimeout(streamSettleTimer)
        streamSettleTimer = null
      }
      settleTimerDone = true
      settlingAssistantMessageId.value = null
      isStreamSettling.value = false
      isActiveProcessDraining.value = false
      isActiveRendererDraining.value = false
      handleThinkingComplete()
      return
    }
    // 正文输出完，流式结束：等待收起动效、思考尾段排空与文本蓄洪池完全排空，保留用户主动上滑锁定态
    settlingAssistantMessageId.value = tail.id
    isStreamSettling.value = true
    restartSettleTimer(450)
    if (!isActiveProcessDraining.value) {
      handleThinkingComplete()
    } else {
      scheduleThinkingFallback()
    }
  } else if (streaming) {
    if (streamSettleTimer) {
      clearTimeout(streamSettleTimer)
      streamSettleTimer = null
    }
    clearThinkingFallbackTimer()
    settleTimerDone = true
    const prevAssistant = [...storedChatMessages.value].reverse().find((m) => m.role === 'ASSISTANT' && m.status !== 'PENDING')
    lastAssistantIdBeforeStream = prevAssistant?.id ?? null
    settlingAssistantMessageId.value = null
    isActiveProcessDraining.value = false
    isActiveRendererDraining.value = false
    isStreamSettling.value = false
    isThinkingComplete.value = false
  }
})

watch([streamingReasoning, streamingTools, streamingContent, () => streamingParts.value.length], ([_reasoning, _tools, content, partsLen]) => {
  if (isAiStreaming.value && !isThinkingComplete.value && (content || partsLen > 0)) {
    // 只要思考蓄洪池不再排空即放行正文；仍在平滑排空时让思考区优雅吐完末尾数帧（上限 1.5s）
    if (!isActiveProcessDraining.value) {
      handleThinkingComplete()
    } else {
      scheduleThinkingFallback()
    }
  }
})

const expandedCitationsMap = ref<Record<string, boolean>>({})

watch(() => chatStore.activeSession?.id, () => {
  expandedCitationsMap.value = {}
  if (streamSettleTimer) {
    clearTimeout(streamSettleTimer)
    streamSettleTimer = null
  }
  clearThinkingFallbackTimer()
  cancelProgrammaticScrollFrame()
  settleTimerDone = true
  lastAssistantIdBeforeStream = null
  settlingAssistantMessageId.value = null
  isActiveProcessDraining.value = false
  isActiveRendererDraining.value = false
  isStreamSettling.value = false
  isAutoScrollLocked.value = false
  userScrolledUpIntent = false
})

const isCitationsExpanded = (msgId: string) => Boolean(expandedCitationsMap.value[msgId])

const toggleCitations = (msgId: string) => {
  expandedCitationsMap.value = {
    ...expandedCitationsMap.value,
    [msgId]: !expandedCitationsMap.value[msgId],
  }
}

const isLastAssistantMessage = (msgId: string) => {
  for (let i = chatMessages.value.length - 1; i >= 0; i -= 1) {
    if (chatMessages.value[i].role === 'assistant') {
      return chatMessages.value[i].id === msgId
    }
  }
  return false
}

const copyAssistantReply = async (content: string) => {
  const ok = await copyTextSafely(content)
  if (ok) {
    ElMessage.success(t(messages.copied))
    return
  }
  ElNotification({ title: '复制失败', message: '当前环境不支持自动复制，请手动选择文本。', type: 'warning', position: 'top-right' })
}

const appendAssistantReplyToNote = async (content: string) => {
  const trimmed = content.trim()
  if (!trimmed || !subjectId.value || isAppendingReplyToNote.value) return
  const targetSubjectId = subjectId.value
  const loginGeneration = authStore.loginGeneration
  isAppendingReplyToNote.value = true
  try {
    let savedNote = null
    if (centerView.value === 'note' && activeNoteId.value) {
      const currentNote = noteStore.getNoteById(activeNoteId.value)
      if (currentNote && currentNote.subjectId === targetSubjectId) {
        const dirty = noteEditorRef.value?.consumePendingDraft()
        if (dirty && dirty.noteId === currentNote.id) {
          await noteStore.updateNote(dirty.noteId, {
            title: dirty.title,
            contentMarkdown: dirty.contentMarkdown,
          })
          if (!isComponentMounted || subjectId.value !== targetSubjectId || authStore.loginGeneration !== loginGeneration) {
            return
          }
        }
        savedNote = await noteStore.appendToNote(currentNote.id, trimmed)
      }
    }
    if (!savedNote) {
      if (!isComponentMounted || subjectId.value !== targetSubjectId || authStore.loginGeneration !== loginGeneration) {
        return
      }
      savedNote = await noteStore.appendToAiNote({
        subjectId: targetSubjectId,
        noteKind: 'SUBJECT_AI',
        title: `${activeSubject.value?.name || '本学科'} · 总览笔记`,
        snippet: trimmed,
      })
    }
    if (!isComponentMounted || subjectId.value !== targetSubjectId || authStore.loginGeneration !== loginGeneration) {
      return
    }
    if (savedNote && centerView.value === 'note') {
      activeNoteId.value = savedNote.id
      if (activeEditorNote.value?.id === savedNote.id || activeNoteId.value === savedNote.id) {
        await nextTick()
        if (!isComponentMounted || subjectId.value !== targetSubjectId || authStore.loginGeneration !== loginGeneration) {
          return
        }
        noteExternalSyncVersion.value += 1
      }
    }
    ElMessage.success('已追加到笔记')
  } catch (error) {
    if (error instanceof SyncScopeChangedError
      || !isComponentMounted || subjectId.value !== targetSubjectId || authStore.loginGeneration !== loginGeneration) {
      return
    }
    ElMessage.error(error instanceof Error ? error.message : '追加到笔记失败')
  } finally {
    if (isComponentMounted && subjectId.value === targetSubjectId && authStore.loginGeneration === loginGeneration) {
      isAppendingReplyToNote.value = false
    }
  }
}

const saveAssistantReplyAsBlock = (content: string) => {
  if (!content.trim()) return
  selectedText.value = content.slice(0, 4000)
  selectionScope.value = 'chat'
  selectionPosition.value = null
  showKnowledgeEditor.value = true
}

const sendChat = async () => {
  if (!canSendWorkspaceChat.value) return
  const msg = chatInput.value.trim()
  const selectionToSend = quotedSelection.value ? quotedSelection.value.slice(0, 4000) : undefined
  if (!msg && !selectionToSend) return
  if (!guardWorkspaceChatSourcesReady()) return
  const targetSubjectId = subjectId.value
  const loginGeneration = authStore.loginGeneration
  const draftInput = chatInput.value
  const draftQuote = quotedSelection.value
  const contentToSend = msg || '请围绕我引用的这段内容进行详细讲解和要点梳理。'
  chatInput.value = ''
  quotedSelection.value = ''
  if (chatInputRef.value) {
    chatInputRef.value.value = ''
    chatInputRef.value.style.height = '36px'
  }
  nextTick(() => {
    autoResizeInput()
  })
  isAutoScrollLocked.value = false
  scrollChatToBottom()
  try {
    await chatStore.sendMessage(contentToSend, {
      ...aiChatReferenceOptions(),
      selectionText: selectionToSend,
    })
  } catch (error) {
    if (error instanceof SyncScopeChangedError || (error instanceof DOMException && error.name === 'AbortError')) {
      return
    }
    if (!isComponentMounted || subjectId.value !== targetSubjectId || authStore.loginGeneration !== loginGeneration) {
      return
    }
    if (!chatStore.pendingMessage && !chatInput.value) {
      chatInput.value = draftInput
      if (!quotedSelection.value && draftQuote) {
        quotedSelection.value = draftQuote
      }
      nextTick(() => {
        autoResizeInput()
      })
    }
    const safe = classifyClientError(error, 'CHAT')
    logClientError('[SubjectWorkspace] chat send failed', error, safe)
    ElNotification({ title: 'AI 请求失败', message: safe.message, type: 'error', position: 'top-right' })
  }
}

const retryChat = async () => {
  if (!canSendWorkspaceChat.value) return
  const pending = pendingChatMessage.value
  if (!pending) return
  const targetSubjectId = subjectId.value
  const loginGeneration = authStore.loginGeneration
  isAutoScrollLocked.value = false
  scrollChatToBottom()
  try {
    await chatStore.retryPendingMessage(pending.id)
  } catch (error) {
    if (error instanceof SyncScopeChangedError || (error instanceof DOMException && error.name === 'AbortError')
      || !isComponentMounted || subjectId.value !== targetSubjectId || authStore.loginGeneration !== loginGeneration) {
      return
    }
    const safe = classifyClientError(error, 'CHAT')
    logClientError('[SubjectWorkspace] chat retry failed', error, safe)
    ElNotification({ title: 'AI 请求失败', message: safe.message, type: 'error', position: 'top-right' })
  }
}

const handleRetryAssistantMessage = async (msgId: string) => {
  if (!canSendWorkspaceChat.value) return
  const targetSubjectId = subjectId.value
  const loginGeneration = authStore.loginGeneration
  isAutoScrollLocked.value = false
  try {
    await chatStore.retryPendingMessage(msgId)
  } catch (error) {
    if (error instanceof SyncScopeChangedError || (error instanceof DOMException && error.name === 'AbortError')
      || !isComponentMounted || subjectId.value !== targetSubjectId || authStore.loginGeneration !== loginGeneration) {
      return
    }
    const safe = classifyClientError(error, 'CHAT')
    logClientError('[SubjectWorkspace] assistant retry failed', error, safe)
    ElNotification({ title: 'AI 请求失败', message: safe.message, type: 'error', position: 'top-right' })
  }
}

const handleRegenerateAssistantMessage = async (msgId: string) => {
  if (!canSendWorkspaceChat.value || isAiDisplayStreaming.value) return
  const idx = chatMessages.value.findIndex((m) => m.id === msgId)
  if (idx < 0) return
  const target = chatMessages.value[idx]
  if (target.status === 'FAILED' || target.status === 'INTERRUPTED') {
    await handleRetryAssistantMessage(msgId)
    return
  }
  let promptMsg: ChatMsg | undefined
  for (let i = idx - 1; i >= 0; i -= 1) {
    if (chatMessages.value[i].role === 'user') {
      promptMsg = chatMessages.value[i]
      break
    }
  }
  if (!promptMsg || !promptMsg.content.trim()) return
  const targetSubjectId = subjectId.value
  const loginGeneration = authStore.loginGeneration
  isAutoScrollLocked.value = false
  scrollChatToBottom()
  try {
    await chatStore.sendMessage(promptMsg.content, {
      ...aiChatReferenceOptions(),
      selectionText: promptMsg.quoteText,
    })
  } catch (error) {
    if (error instanceof SyncScopeChangedError || (error instanceof DOMException && error.name === 'AbortError')
      || !isComponentMounted || subjectId.value !== targetSubjectId || authStore.loginGeneration !== loginGeneration) {
      return
    }
    const safe = classifyClientError(error, 'CHAT')
    logClientError('[SubjectWorkspace] regenerate failed', error, safe)
    ElNotification({ title: 'AI 请求失败', message: safe.message, type: 'error', position: 'top-right' })
  }
}

const handleRecoverUnknown = async () => {
  if (!canUseWorkspaceChat.value) return
  const targetSubjectId = subjectId.value
  const loginGeneration = authStore.loginGeneration
  try {
    const ok = await chatStore.recoverUnknownAttempt()
    if (!isComponentMounted || subjectId.value !== targetSubjectId || authStore.loginGeneration !== loginGeneration) return
    if (ok) {
      ElNotification({
        title: '会话已恢复',
        message: '未知状态已结束并释放，您可以继续提问或重试未完成的回复。',
        type: 'success',
        position: 'top-right',
      })
    }
  } catch (error) {
    if (error instanceof SyncScopeChangedError
      || !isComponentMounted || subjectId.value !== targetSubjectId || authStore.loginGeneration !== loginGeneration) {
      return
    }
    const safe = classifyClientError(error, 'CHAT')
    logClientError('[SubjectWorkspace] recover attempt failed', error, safe)
    ElNotification({ title: '恢复失败', message: safe.message, type: 'error', position: 'top-right' })
  }
}

const showChatHistoryDrawer = ref(false)
const isLoadingChatHistory = ref(false)
let chatHistoryLoadSeq = 0
const renamingSessionId = ref<string | null>(null)
const renamingSessionTitle = ref('')
const dismissedLockedBannerKey = ref<string | null>(null)

const subjectChatSessions = computed(() =>
  chatStore.sessions.filter((session) => session.subjectId === subjectId.value),
)

const lockedScopeBannerKey = computed(() => {
  if (!isScopeLocked.value || !selectedFile.value || !boundScope.value) return null
  return `${chatStore.activeSessionId || ''}:${selectedFile.value.id}`
})

const showLockedScopeSwitchBanner = computed(() => {
  const file = selectedFile.value
  const scope = boundScope.value
  if (!file || !scope || !isScopeLocked.value || isAiDisplayStreaming.value) return false
  if (dismissedLockedBannerKey.value && dismissedLockedBannerKey.value === lockedScopeBannerKey.value) {
    return false
  }
  if (scope.retrievalMode === 'SUBJECT') return false
  if (scope.retrievalMode === 'AUTO') return scope.currentSourceId !== file.id
  return !(scope.sourceIds || []).includes(file.id)
})

const dismissLockedScopeBanner = () => {
  if (lockedScopeBannerKey.value) {
    dismissedLockedBannerKey.value = lockedScopeBannerKey.value
  }
}

const startNewChatForCurrentFile = () => {
  const file = selectedFile.value
  if (!file || isAiDisplayStreaming.value) return
  dismissedLockedBannerKey.value = null
  aiReferenceScope.value = 'AUTO'
  selectedAiSourceIds.value = [file.id]
  isAutoScrollLocked.value = false
  void startFreshChatSession(file.name, true)
}

const loadSubjectChatHistory = async () => {
  const targetSubjectId = subjectId.value
  const loginGeneration = authStore.loginGeneration
  if (!targetSubjectId) return
  const seq = ++chatHistoryLoadSeq
  isLoadingChatHistory.value = true
  try {
    await chatStore.loadSessions(targetSubjectId)
  } catch (error) {
    if (isComponentMounted && seq === chatHistoryLoadSeq && subjectId.value === targetSubjectId && authStore.loginGeneration === loginGeneration) {
      ElMessage.error(error instanceof Error ? error.message : '加载历史对话失败')
    }
  } finally {
    if (isComponentMounted && seq === chatHistoryLoadSeq && subjectId.value === targetSubjectId && authStore.loginGeneration === loginGeneration) {
      isLoadingChatHistory.value = false
    }
  }
}

const toggleChatHistoryDrawer = () => {
  showChatHistoryDrawer.value = !showChatHistoryDrawer.value
  if (showChatHistoryDrawer.value) {
    showModelMenu.value = false
    void loadSubjectChatHistory()
  } else {
    renamingSessionId.value = null
    renamingSessionTitle.value = ''
  }
}

const selectHistorySession = async (session: ChatSession) => {
  if (isAiDisplayStreaming.value || !subjectId.value) return
  const targetSubjectId = subjectId.value
  const loginGeneration = authStore.loginGeneration
  chatSessionInitialization = null
  try {
    await chatStore.loadMessages(session.id)
    if (
      !isComponentMounted
      || subjectId.value !== targetSubjectId
      || authStore.loginGeneration !== loginGeneration
      || chatSessionInitialization !== null
      || chatStore.activeSession?.id !== session.id
    ) {
      return
    }
    workspaceChatSession.value = { subjectId: targetSubjectId, sessionId: session.id }
    isAutoScrollLocked.value = false
    showChatHistoryDrawer.value = false
    scrollChatToBottom()
  } catch (error) {
    if (isComponentMounted && subjectId.value === targetSubjectId && authStore.loginGeneration === loginGeneration) {
      ElMessage.error(error instanceof Error ? error.message : '加载历史对话失败')
    }
  }
}

const startRenameSession = (session: ChatSession) => {
  renamingSessionId.value = session.id
  renamingSessionTitle.value = session.title || ''
}

const cancelRenameSession = () => {
  renamingSessionId.value = null
  renamingSessionTitle.value = ''
}

const commitRenameSession = async (session: ChatSession) => {
  if (isRenamingSession.value) return
  const nextTitle = renamingSessionTitle.value.trim()
  if (!nextTitle) {
    cancelRenameSession()
    return
  }
  const targetSubjectId = subjectId.value
  const loginGeneration = authStore.loginGeneration
  isRenamingSession.value = true
  try {
    await chatStore.renameSession(session.id, nextTitle)
    if (!isComponentMounted || subjectId.value !== targetSubjectId || authStore.loginGeneration !== loginGeneration) {
      return
    }
    cancelRenameSession()
    ElMessage.success('对话已重命名')
  } catch (error) {
    if (error instanceof SyncScopeChangedError) return
    if (isComponentMounted && subjectId.value === targetSubjectId && authStore.loginGeneration === loginGeneration) {
      ElMessage.error(error instanceof Error ? error.message : '重命名对话失败')
    }
  } finally {
    if (isComponentMounted && subjectId.value === targetSubjectId && authStore.loginGeneration === loginGeneration) {
      isRenamingSession.value = false
    }
  }
}

const deleteHistorySession = async (session: ChatSession) => {
  if (isAiDisplayStreaming.value || deletingSessionIds.value.has(session.id)) return
  const targetSubjectId = subjectId.value
  const loginGeneration = authStore.loginGeneration
  deletingSessionIds.value = new Set(deletingSessionIds.value).add(session.id)
  try {
    try {
      await ElMessageBox.confirm(
        `确定删除对话“${session.title || '未命名对话'}”吗？删除后无法恢复。`,
        '删除对话',
        {
          type: 'warning',
          confirmButtonText: '删除',
          cancelButtonText: '取消',
        },
      )
    } catch {
      return
    }
    if (!isComponentMounted || subjectId.value !== targetSubjectId || authStore.loginGeneration !== loginGeneration || isAiDisplayStreaming.value) {
      return
    }
    const wasActive = session.id === chatStore.activeSessionId
    try {
      await chatStore.deleteSession(session.id)
      if (!isComponentMounted || subjectId.value !== targetSubjectId || authStore.loginGeneration !== loginGeneration) {
        return
      }
      if (renamingSessionId.value === session.id) cancelRenameSession()
      if (wasActive) {
        workspaceChatSession.value = null
        void startFreshChatSession('学科对话', false)
      }
      ElMessage.success('对话已删除')
    } catch (error) {
      if (error instanceof SyncScopeChangedError) return
      if (isComponentMounted && subjectId.value === targetSubjectId && authStore.loginGeneration === loginGeneration) {
        ElMessage.error(error instanceof Error ? error.message : '删除对话失败')
      }
    }
  } finally {
    if (isComponentMounted && subjectId.value === targetSubjectId && authStore.loginGeneration === loginGeneration) {
      const next = new Set(deletingSessionIds.value)
      next.delete(session.id)
      deletingSessionIds.value = next
    }
  }
}

const clearChat = () => {
  isAutoScrollLocked.value = false
  if (!chatSessionInitialization) void startFreshChatSession('学科对话', true)
}

const handleNewChatClick = () => {
  if (chatSessionInitialization) return
  showChatHistoryDrawer.value = false
  dismissedLockedBannerKey.value = null
  isAutoScrollLocked.value = false
  void startFreshChatSession('学科对话', true)
}

const submitChatActivity = async (questionId: string, answer: import('@/types/chatContent').ChatActivityAnswer) => {
  if (!canSendWorkspaceChat.value) return
  const block = storedChatMessages.value.flatMap((message) => message.parts)
    .find((part): part is Extract<import('@/types/chatContent').ChatContentPart, { kind: 'block' }> => part.kind === 'block' && part.questionId === questionId)
  if (!block) return
  const targetSubjectId = subjectId.value
  const loginGeneration = authStore.loginGeneration
  try {
    await chatStore.submitActivity(questionId, answer, block)
  } catch (error) {
    if (error instanceof SyncScopeChangedError || (error instanceof DOMException && error.name === 'AbortError')
      || !isComponentMounted || subjectId.value !== targetSubjectId || authStore.loginGeneration !== loginGeneration) {
      return
    }
    const safe = classifyClientError(error, 'CHAT')
    ElNotification({ title: '提交失败', message: safe.message, type: 'error', position: 'top-right' })
  }
}

const handleCitationClick = (cite: ChatCitationView) => {
  const byId = cite.sourceId
    ? activeSourceFiles.value.find((f) => f.id === cite.sourceId)
    : undefined
  const titleLower = cite.title.toLowerCase()
  const match = byId || activeSourceFiles.value.find(
    (f) => f.name === cite.title || f.name.toLowerCase() === titleLower || f.name.includes(cite.title) || cite.title.includes(f.name),
  )
  if (!match) {
    ElMessage.info('未在当前学科资料中找到该来源文件')
    return
  }
  centerView.value = 'preview'
  void selectFile(match.id)
}

const updateSelectionPosition = (scope: 'preview' | 'chat') => {
  nextTick(() => {
    const selection = typeof window !== 'undefined' ? window.getSelection() : null
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
      if (!showKnowledgeEditor.value) {
        selectedText.value = ''
        selectionScope.value = null
        selectionPosition.value = null
      }
      return
    }
    const text = selection.toString().trim().slice(0, 4000)
    if (!text) {
      if (!showKnowledgeEditor.value) {
        selectedText.value = ''
        selectionScope.value = null
        selectionPosition.value = null
      }
      return
    }
    const range = selection.getRangeAt(0)
    const anchor = range.commonAncestorContainer
    const anchorElement = anchor.nodeType === Node.ELEMENT_NODE ? anchor as Element : anchor.parentElement
    const chatSelection = anchorElement?.closest('.chat-message-text-selection')
    const wrapper = scope === 'chat' ? chatScrollRef.value : previewPaneWrapperRef.value
    if (!wrapper || (scope === 'chat' && !chatSelection) || (scope === 'preview' && chatSelection)) {
      selectionScope.value = null
      selectionPosition.value = null
      return
    }
    const rangeRect = range.getBoundingClientRect()
    if (!rangeRect || (rangeRect.width === 0 && rangeRect.height === 0)) {
      selectionPosition.value = null
      return
    }
    selectedText.value = text
    selectionScope.value = scope
    const showBelow = rangeRect.top < 56
    const top = showBelow
      ? Math.min(rangeRect.bottom + 8, window.innerHeight - 44)
      : Math.max(8, rangeRect.top - 8)
    const clampedLeft = Math.max(140, Math.min(rangeRect.left + rangeRect.width / 2, window.innerWidth - 140))

    selectionPosition.value = {
      top,
      left: clampedLeft,
      showBelow,
    }
  })
}

const handleTextSelected = (text: string) => {
  selectedText.value = text.slice(0, 4000)
  updateSelectionPosition('preview')
}

const clearSelection = () => {
  selectedText.value = ''
  selectionScope.value = null
  selectionPosition.value = null
  if (typeof window !== 'undefined') {
    window.getSelection()?.removeAllRanges()
  }
}

const addSelectionToChat = () => {
  if (!selectedText.value) return
  quotedSelection.value = [quotedSelection.value, selectedText.value].filter(Boolean).join('\n\n').slice(0, 4000)
  clearSelection()
  nextTick(() => {
    chatInputRef.value?.focus()
  })
}

const goToProcessingCenter = () => {
  showNotReadyDialog.value = false
  router.push('/asset')
}
const sendSelectionQuestion = async (prompt: string) => {
  if (!canSendWorkspaceChat.value || !selectedText.value) return
  if (!guardWorkspaceChatSourcesReady()) return
  const targetSubjectId = subjectId.value
  const loginGeneration = authStore.loginGeneration
  try {
    await chatStore.sendMessage(prompt, { ...aiChatReferenceOptions(), selectionText: selectedText.value })
  } catch (error) {
    if (error instanceof SyncScopeChangedError || (error instanceof DOMException && error.name === 'AbortError')
      || !isComponentMounted || subjectId.value !== targetSubjectId || authStore.loginGeneration !== loginGeneration) {
      return
    }
    const safe = classifyClientError(error, 'CHAT')
    logClientError('[SubjectWorkspace] selection chat failed', error, safe)
    ElNotification({ title: 'AI 请求失败', message: safe.message, type: 'error', position: 'top-right' })
  }
}
const explainSelection = () => { void sendSelectionQuestion('请解释我选中的内容，并指出其中的关键概念。') }
const askSelection = () => {
  if (!canSendWorkspaceChat.value) return
  void sendSelectionQuestion('请围绕我选中的内容继续讲解：')
}
void explainSelection
void askSelection
const saveSelection = () => {
  selectionPosition.value = null
  showKnowledgeEditor.value = true
}
const saveKnowledgeBlock = async (value: { title: string; content: string }) => {
  if (!showKnowledgeEditor.value || !activeSubject.value) return
  const isPreviewSelection = selectionScope.value === 'preview'
  const validSourceFileId = isPreviewSelection
    && activeSourceFiles.value.some(f => f.id === selectedFileId.value && f.subjectId === subjectId.value)
    ? (selectedFileId.value || undefined)
    : undefined
  const newId = await createKnowledgeBlock({
    subjectId: subjectId.value,
    sourceFileId: validSourceFileId,
    subject: activeSubject.value.name,
    title: value.title,
    content: value.content,
    source: isPreviewSelection ? selectedFile.value?.name || '选中文本' : t(messages.chatSelectionSource),
  })
  if (!newId) return
  showKnowledgeEditor.value = false
  clearSelection()
  selectedBlockId.value = newId
  ElNotification({ title: '已保存为知识块', type: 'success', position: 'top-right' })
}

const createKnowledgeBlock = async (block: Parameters<typeof blockStore.addBlock>[0]) => {
  if (isCreatingKnowledgeBlock.value) return
  const loginGeneration = authStore.loginGeneration
  const subjectSwitchGeneration = currentSubjectSwitchGen
  const isCurrent = () => isComponentMounted && authStore.loginGeneration === loginGeneration
    && currentSubjectSwitchGen === subjectSwitchGeneration && subjectId.value === block.subjectId
  isCreatingKnowledgeBlock.value = true
  try {
    const id = await blockStore.addBlock(block)
    if (isCurrent()) return id
  } catch {
    if (!isCurrent()) return
    ElNotification({
      title: '保存失败',
      message: '知识块保存失败，请重试',
      type: 'error',
      position: 'top-right'
    })
  } finally {
    isCreatingKnowledgeBlock.value = false
  }
}

// ===== Lifecycle =====
let chatSessionInitialization: Promise<string | undefined> | null = null
const workspaceChatSession = ref<{ subjectId: string; sessionId: string } | null>(null)
const canUseWorkspaceChat = computed(() => workspaceChatSession.value !== null
  && workspaceChatSession.value.subjectId === subjectId.value
  && workspaceChatSession.value.sessionId === chatStore.activeSession?.id)
const canSendWorkspaceChat = computed(() => canUseWorkspaceChat.value
  && !isAiStreaming.value && !chatStore.activeRun?.executionActive && !chatStore.isRecovering)

const startFreshChatSession = (fallbackTitle = '学科对话', createNew = false) => {
  const id = subjectId.value
  const loginGeneration = authStore.loginGeneration
  const previousSession = workspaceChatSession.value
  workspaceChatSession.value = null
  const title = activeSubject.value?.name || fallbackTitle
  const pending = (id
    ? (createNew ? chatStore.startNewSubjectConversation(id, title) : chatStore.startSubjectConversation(id, title))
    : chatStore.startNewSession()
  ).catch((error) => {
    if (chatSessionInitialization !== pending || !isComponentMounted || subjectId.value !== id
      || authStore.loginGeneration !== loginGeneration) return undefined
    if (previousSession?.subjectId === id && previousSession.sessionId === chatStore.activeSession?.id) {
      workspaceChatSession.value = previousSession
    }
    ElNotification({ title: '对话初始化失败', message: error instanceof Error ? error.message : '请稍后重试', type: 'error' })
    return undefined
  })
  chatSessionInitialization = pending
  void pending.then(sessionId => {
    if (chatSessionInitialization !== pending) return
    chatSessionInitialization = null
    if (isComponentMounted && subjectId.value === id && authStore.loginGeneration === loginGeneration && sessionId) {
      workspaceChatSession.value = { subjectId: id, sessionId }
    }
  })
  return pending
}

let processingRefreshTimer: ReturnType<typeof setInterval> | null = null
let processingRefreshInFlight = false
let unsubscribeWorkspaceProjection: (() => void) | null = null
let currentSubjectSwitchGen = 0
let fileSelectionGen = 0
let isComponentMounted = false

const hasWorkspaceProcessingActivity = () =>
  documentProcessingStore.hasPendingJobs
  || documentProcessingStore.pausedDraftSourceIds.length > 0
  || activeSourceFiles.value.some((file) =>
    (!file.type || file.type === 'FILE')
    && Boolean(file.ingestionStatus)
    && file.ingestionStatus !== 'READY'
    && file.ingestionStatus !== 'FAILED',
  )

const tickProcessingRefresh = () => {
  if (!isComponentMounted || processingRefreshInFlight) return
  if (document.visibilityState === 'hidden' || !hasWorkspaceProcessingActivity()) return
  processingRefreshInFlight = true
  void documentProcessingStore.refresh()
    .catch(() => undefined)
    .finally(() => {
      processingRefreshInFlight = false
    })
}

const startProcessingRefresh = () => {
  if (!isComponentMounted || processingRefreshTimer !== null) return
  processingRefreshTimer = setInterval(tickProcessingRefresh, 1500)
}

const stopProcessingRefresh = () => {
  if (processingRefreshTimer !== null) {
    clearInterval(processingRefreshTimer)
    processingRefreshTimer = null
  }
  processingRefreshInFlight = false
}

const handleDocSelectionChange = () => {
  const selection = typeof window !== 'undefined' ? window.getSelection() : null
  if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
    if (!showKnowledgeEditor.value) {
      selectedText.value = ''
      selectionScope.value = null
      selectionPosition.value = null
    }
  }
}

const routeSubject = computed(() => subjectStore.subjects.find((item) => item.id === subjectId.value) ?? null)
const hadActiveSubjectForId = ref<string | null>(null)

watch(
  [() => subjectId.value, () => routeSubject.value, () => subjectStore.isLoading, () => subjectStore.hasLoaded, () => authStore.isAuthenticated, () => authStore.loginGeneration],
  ([id, subject, loading, hasLoaded, authenticated]) => {
    if (!id) {
      hadActiveSubjectForId.value = null
      return
    }
    if (subject && subject.id === id) {
      hadActiveSubjectForId.value = id
      return
    }
    if (hadActiveSubjectForId.value !== null && hadActiveSubjectForId.value !== id) {
      hadActiveSubjectForId.value = null
    }
    if (isComponentMounted && (!route.params || route.params.id === subjectId.value)
      && authenticated && !loading && !subject && (hadActiveSubjectForId.value === id || Boolean(hasLoaded))) {
      hadActiveSubjectForId.value = null
      stopAllManualOverviews()
      void router.replace('/subjects')
    }
  },
  { immediate: true },
)

onMounted(async () => {
  if (typeof window !== 'undefined') {
    document.addEventListener('selectionchange', handleDocSelectionChange)
    if (typeof window.addEventListener === 'function') {
      window.addEventListener('keydown', handleWorkspaceKeydown)
    }
    unsubscribeOverviewCache = subscribeOverviewCacheUpdated(
      window,
      (detail) => Boolean(authStore.isAuthenticated && authStore.user?.id === detail.userId && authStore.serverDeviceId === detail.serverDeviceId),
      async (detail) => {
        if (!isComponentMounted) return
        const isCurrentSubject = detail.scopeType === 'SUBJECT' && detail.scopeId === subjectId.value
        const isCurrentFile = detail.scopeType === 'FILE' && activeSourceFiles.value.some(file => file.id === detail.scopeId
          && (detail.removed || !file.ingestionRevision || !detail.revisionKey || file.ingestionRevision === detail.revisionKey))
        if (isCurrentSubject || isCurrentFile) {
          if (!detail.removed) {
            const manualKey = `${detail.scopeType === 'FILE' ? 'file' : 'subject'}:${detail.scopeId}`
            const hasManual = typeof manualOverviewHandles !== 'undefined' && typeof manualOverviewLaunchTokens !== 'undefined'
              && (manualOverviewHandles.has(manualKey) || manualOverviewLaunchTokens.has(manualKey))
            if (!hasManual) {
              if (detail.scopeType === 'FILE') setFileGenerating(detail.scopeId, false)
              else subjectOverviewGenerating.value = false
            }
          }
          if (!await refreshOverviewCache().catch(() => false)) return
        }
      }
    )
  }
  const mountedPath = route.path
  isComponentMounted = true
  if (subjectId.value && authStore.isAuthenticated && !subjectStore.isLoading && subjectStore.hasLoaded === true && !routeSubject.value) {
    stopAllManualOverviews()
    void router.replace('/subjects')
    return
  }
  unsubscribeWorkspaceProjection = subscribeProjectionChange((change) => {
    if (!isComponentMounted) return
    if (change.origin === 'reset') {
      hadActiveSubjectForId.value = null
      resetTransientActionState()
      stopAllManualOverviews()
      overviewRepository = null
      overviewGeneration = null
      subjectOverviewRecord.value = null
      fileOverviewRecords.value = {}
      isSubjectOverviewStale.value = false
      subjectOverviewManualError.value = null
      fileOverviewManualErrors.value = {}
      subjectOverviewGenerating.value = false
      generatingFileIds.value = new Set()
      selectedFileId.value = null
      activeNoteId.value = null
      noteScopeContext.value = null
      selectedBlockId.value = null
      blockDialogVisible.value = false
      selectedSummaryScope.value = null
      centerView.value = 'overview'
      return
    }
    if (!authStore.isAuthenticated || change.origin === 'review') return
    const currentId = subjectId.value
    if (!currentId || (change.subjectId && change.subjectId !== currentId)) return
    if (
      (change.resourceTypes.has('REVIEW_STATE') || change.resourceTypes.has('KNOWLEDGE_BLOCK'))
      && centerView.value === 'blocks'
    ) {
      void reviewStore.loadSubjectStates(currentId).catch(() => undefined)
    }
  })
  startProcessingRefresh()
  startBlockReviewClock()
  const mountGen = ++currentSubjectSwitchGen
  const mountFileGen = ++fileSelectionGen
  const initialRequestedNoteId = typeof route.query.noteId === 'string' ? route.query.noteId.trim() : ''
  const chatInitialization = startFreshChatSession()
  const id = subjectId.value
  if (id) {
    if (!isComponentMounted || currentSubjectSwitchGen !== mountGen || subjectId.value !== id) return
    if (authStore.isAuthenticated && subjectStore.hasLoaded === false && !subjectStore.isLoading) {
      void subjectStore.loadSubjects().catch(() => undefined)
    }
    subjectStore.setActiveSubject(id, { skipSourceLoad: true })
    const blocksPromise = blockStore.fetchBlocks(id).catch((error) => {
      console.warn('[SubjectWorkspace] blocks load deferred', error)
    })
    await subjectStore.loadSourceFiles(id)
    if (!isComponentMounted || currentSubjectSwitchGen !== mountGen || subjectId.value !== id) return
    await Promise.all([ensureOverviewRuntime(), blocksPromise, noteStore.loadLocalNotes().catch(() => [])])
    if (!isComponentMounted || route.path !== mountedPath || currentSubjectSwitchGen !== mountGen || subjectId.value !== id) return
    const requestedNoteId = (typeof route.query.noteId === 'string' ? route.query.noteId.trim() : '') || initialRequestedNoteId
    const matchedNote = requestedNoteId
      ? noteStore.notesForSubject(id).find((item) => item.id === requestedNoteId)
      : undefined
    if (route.query.view === 'review' || route.query.view === 'stats') {
      centerView.value = route.query.view
      tier2Open.value = false
    } else if (route.query.view === 'blocks') {
      centerView.value = 'blocks'
      tier2Open.value = false
    } else if (matchedNote) {
      openNoteInEditor(matchedNote.id)
      if (route.query.noteId && route.path === mountedPath) {
        const query = { ...route.query }
        delete query.noteId
        void router.replace({ query })
      }
    } else if (fileSelectionGen !== mountFileGen) {
      return
    } else if (activeSourceFiles.value.length > 0) {
      const firstFile = activeSourceFiles.value[0]
      aiReferenceScope.value = 'AUTO'
      selectedAiSourceIds.value = [firstFile.id]
      selectedFileId.value = firstFile.id
      centerView.value = 'preview'
      const requestedSourceId = typeof route.query.sourceId === 'string' ? route.query.sourceId.trim() : ''
      const initialFile = (requestedSourceId ? activeSourceFiles.value.find((item) => item.id === requestedSourceId) : undefined) ?? firstFile
      selectedAiSourceIds.value = [initialFile.id]
      selectedFileId.value = initialFile.id
      const sessionId = await chatInitialization
      if (!isComponentMounted || route.path !== mountedPath || currentSubjectSwitchGen !== mountGen || subjectId.value !== id || fileSelectionGen !== mountFileGen) return
      if (!sessionId && !chatStore.activeSession && !chatSessionInitialization) {
        await startFreshChatSession(initialFile.name)
      }
    } else {
      centerView.value = 'overview'
      aiReferenceScope.value = 'SUBJECT'
      selectedAiSourceIds.value = []
    }
  }
})

watch(subjectId, async (newId) => {
  if (route.params && route.params.id !== subjectId.value) return
  const switchGen = ++currentSubjectSwitchGen
  const switchFileGen = ++fileSelectionGen
  const switchRequestedNoteId = typeof route.query.noteId === 'string' ? route.query.noteId.trim() : ''
  stopAllManualOverviews()
  if (newId) {
    // 立即同步清空草稿与选中文件状态，杜绝异步间隙内新学科携带旧状态
    selectedFileId.value = null
    selectedText.value = ''
    selectionPosition.value = null
    quotedSelection.value = ''
    selectedAiSourceIds.value = []
    aiReferenceScope.value = 'SUBJECT'
    sourceStore.clearActiveSourceFiles()
    selectedSummaryScope.value = null
    subjectOverviewRecord.value = null
    fileOverviewRecords.value = {}
    isSubjectOverviewStale.value = false
    subjectOverviewManualError.value = null
    fileOverviewManualErrors.value = {}
    subjectOverviewGenerating.value = false
    generatingFileIds.value = new Set()

    if (isComponentMounted && (!route.params || route.params.id === subjectId.value)
      && authStore.isAuthenticated && !subjectStore.isLoading && subjectStore.hasLoaded === true && !routeSubject.value) {
      stopAllManualOverviews()
      void router.replace('/subjects')
      return
    }
    if (authStore.isAuthenticated && subjectStore.hasLoaded === false && !subjectStore.isLoading) {
      void subjectStore.loadSubjects().catch(() => undefined)
    }

    subjectStore.setActiveSubject(newId, { skipSourceLoad: true })

    const chatInitialization = startFreshChatSession()
    if (!isComponentMounted || currentSubjectSwitchGen !== switchGen || subjectId.value !== newId) return

    const blocksPromise = blockStore.fetchBlocks(newId).catch((error) => {
      console.warn('[SubjectWorkspace] blocks load deferred', error)
    })
    await subjectStore.loadSourceFiles(newId)
    if (!isComponentMounted || currentSubjectSwitchGen !== switchGen || subjectId.value !== newId) return

    await Promise.all([ensureOverviewRuntime(), blocksPromise, noteStore.loadLocalNotes().catch(() => [])])
    if (!isComponentMounted || (route.params && route.params.id !== subjectId.value) || currentSubjectSwitchGen !== switchGen || subjectId.value !== newId) return
    const requestedNoteId = (typeof route.query.noteId === 'string' ? route.query.noteId.trim() : '') || switchRequestedNoteId
    const matchedNote = requestedNoteId
      ? noteStore.notesForSubject(newId).find((item) => item.id === requestedNoteId)
      : undefined
    if (route.query.view === 'review' || route.query.view === 'stats') {
      centerView.value = route.query.view
      tier2Open.value = false
    } else if (route.query.view === 'blocks') {
      centerView.value = 'blocks'
      tier2Open.value = false
    } else if (matchedNote) {
      openNoteInEditor(matchedNote.id)
      if (route.query.noteId && (!route.params || route.params.id === subjectId.value)) {
        const query = { ...route.query }
        delete query.noteId
        void router.replace({ query })
      }
    } else if (fileSelectionGen !== switchFileGen) {
      return
    } else if (activeSourceFiles.value.length > 0) {
      const firstFile = activeSourceFiles.value[0]
      aiReferenceScope.value = 'AUTO'
      selectedAiSourceIds.value = [firstFile.id]
      selectedFileId.value = firstFile.id
      centerView.value = 'preview'
      const requestedSourceId = typeof route.query.sourceId === 'string' ? route.query.sourceId.trim() : ''
      const initialFile = (requestedSourceId ? activeSourceFiles.value.find((item) => item.id === requestedSourceId) : undefined) ?? firstFile
      selectedAiSourceIds.value = [initialFile.id]
      selectedFileId.value = initialFile.id
      const sessionId = await chatInitialization
      if (!isComponentMounted || currentSubjectSwitchGen !== switchGen || subjectId.value !== newId || fileSelectionGen !== switchFileGen) return
      if (!sessionId && !chatStore.activeSession && !chatSessionInitialization) {
        await startFreshChatSession(initialFile.name)
      }
    } else {
      selectedFileId.value = null
      centerView.value = 'overview'
      aiReferenceScope.value = 'SUBJECT'
      selectedAiSourceIds.value = []
    }
  }
})

watch(
  [() => route.query.sourceId, () => activeSourceFiles.value, () => subjectId.value, () => selectedFileId.value, () => activeSubject.value],
  ([rawSourceId, files, currentSubjId, currentFileId, subject]) => {
    const targetId = typeof rawSourceId === 'string' ? rawSourceId.trim() : ''
    if (!targetId || !currentSubjId || !isComponentMounted || (route.params && route.params.id !== subjectId.value)) return
    const matched = files.find((item) => item.id === targetId && item.subjectId === currentSubjId)
    const isEmptySubjectReady = subject?.id === currentSubjId && (subject.fileCount ?? 0) === 0 && files.length === 0
    const isPreviewReady = currentFileId !== null
    if (!matched && !isPreviewReady && !isEmptySubjectReady) return

    const query = { ...route.query }
    delete query.sourceId
    if (matched) {
      delete query.view
      void selectFile(matched.id)
      closeUnpinnedDrawer()
    }
    void router.replace({ query })
  },
  { immediate: true },
)

watch(
  [() => route.query.noteId, () => noteStore.notes, () => noteStore.isLoading, () => subjectId.value],
  ([rawNoteId, , notesLoading, currentSubjId]) => {
    if (!isComponentMounted || (route.params && route.params.id !== subjectId.value)) return
    const targetNoteId = typeof rawNoteId === 'string' ? rawNoteId.trim() : ''
    if (!targetNoteId || !currentSubjId || notesLoading) return
    const matched = noteStore.notesForSubject(currentSubjId).find((item) => item.id === targetNoteId)
    if (matched) {
      openNoteInEditor(matched.id)
      const query = { ...route.query }
      delete query.noteId
      void router.replace({ query })
    }
  },
)

watch(
  [() => subjectId.value, () => selectedFileId.value, () => activeSourceFiles.value, () => centerView.value, () => activeSubject.value],
  ([currentSubjId, currentFileId, files, view, subject]) => {
    if (!currentSubjId) return
    const scope = currentLearningScope()
    if (!scope) return
    const activeFile = currentFileId
      ? files.find((item) => item.id === currentFileId && item.subjectId === currentSubjId)
      : undefined
    if (activeFile) {
      recordRecentFileVisit(scope, currentSubjId, activeFile.id)
      return
    }
    const emptySubjectLoaded = subject?.id === currentSubjId && (subject.fileCount ?? 0) === 0 && files.length === 0
    if (emptySubjectLoaded || view === 'review' || view === 'stats' || view === 'blocks') {
      recordRecentSubjectVisit(scope, currentSubjId)
    }
  },
  { immediate: true },
)

watch(centerView, (newView, oldView) => {
  if (oldView && oldView !== 'review' && oldView !== 'stats' && (newView === 'review' || newView === 'stats')) {
    lastWorkspaceState.value = {
      view: oldView === 'blocks' || oldView === 'preview' || oldView === 'overview' || oldView === 'note'
        ? oldView
        : (selectedFileId.value ? 'preview' : 'overview'),
      tier2Open: tier2Open.value,
      tier2Mode: tier2Mode.value,
      selectedFileId: selectedFileId.value,
    }
  }
  if (newView === 'review' && oldView !== 'review') {
    if (rightCollapsedBeforeReview.value === null) rightCollapsedBeforeReview.value = rightCollapsed.value
    rightCollapsed.value = true
  } else if (newView !== 'review' && oldView === 'review' && rightCollapsedBeforeReview.value !== null) {
    rightCollapsed.value = rightCollapsedBeforeReview.value
    rightCollapsedBeforeReview.value = null
  }
  if (route.params && route.params.id !== subjectId.value) return
  const queryView = newView === 'review' || newView === 'stats' || newView === 'blocks' ? newView : undefined
  if (route.query.view === queryView && (newView === 'review' || !route.query.reviewState)) return
  const query = { ...route.query }
  if (queryView) query.view = queryView
  else delete query.view
  if (newView !== 'review') delete query.reviewState
  void router.replace({ query })
})

watch(() => route.query.view, (newView) => {
  if (route.params && route.params.id !== subjectId.value) return
  if (newView === 'review' || newView === 'stats' || newView === 'blocks') {
    if (centerView.value !== 'review' && centerView.value !== 'stats' && (newView === 'review' || newView === 'stats')) {
      lastWorkspaceState.value = {
        view: centerView.value === 'blocks' || centerView.value === 'preview' || centerView.value === 'overview' || centerView.value === 'note'
          ? centerView.value
          : (selectedFileId.value ? 'preview' : 'overview'),
        tier2Open: tier2Open.value,
        tier2Mode: tier2Mode.value,
        selectedFileId: selectedFileId.value,
      }
    }
    centerView.value = newView
    closeUnpinnedDrawer()
    return
  }
  if (centerView.value === 'review' || centerView.value === 'stats' || centerView.value === 'blocks') {
    const prev = lastWorkspaceState.value
    if (prev.view === 'preview' && selectedFileId.value) {
      centerView.value = 'preview'
    } else if (prev.view === 'note' && (activeEditorNote.value || noteScopeContext.value)) {
      centerView.value = 'note'
    } else {
      centerView.value = selectedFileId.value ? 'preview' : 'overview'
    }
  }
})

watch(
  [() => subjectId.value, () => activeSubject.value?.name, () => centerView.value, () => tier2Open.value, () => tier2Mode.value, () => drawerPinned.value],
  ([id, name, view, open, mode, pinned]) => {
    if (id) workspaceNavStore.enterWorkspace(id, name || '')
    workspaceNavStore.syncState({
      subjectName: name || '',
      activeView: view,
      drawerOpen: open,
      drawerMode: mode,
      drawerPinned: pinned,
    })
  },
  { immediate: true },
)

watch(() => subjectId.value, () => {
  activeNoteId.value = null
  noteScopeContext.value = null
  resetTransientActionState()
  if (centerView.value === 'note') {
    centerView.value = 'overview'
  }
  showChatHistoryDrawer.value = false
  chatHistoryLoadSeq += 1
  isLoadingChatHistory.value = false
  renamingSessionId.value = null
  renamingSessionTitle.value = ''
  dismissedLockedBannerKey.value = null
  blockSearchQuery.value = ''
})

watch(() => authStore.loginGeneration, () => {
  resetTransientActionState()
}, { flush: 'sync' })

watch(
  [() => centerView.value, () => subjectId.value],
  ([view, id]) => {
    if (view === 'blocks' && id && authStore.isAuthenticated
      && !reviewStore.subjectStatesLoadedBySubjectId[id] && !reviewStore.subjectStatesLoadingBySubjectId[id]) {
      void reviewStore.loadSubjectStates(id).catch(() => undefined)
    }
  },
  { immediate: true },
)

watch(
  () => workspaceNavStore.command,
  (cmd) => {
    if (!cmd) return
    if (cmd.type === 'drawer') {
      toggleTier2(cmd.mode)
      return
    }
    centerView.value = cmd.section
    closeUnpinnedDrawer()
  },
)

watch(
  [() => workspaceNavStore.drawerHoverActive, () => workspaceNavStore.drawerHoverMode],
  ([active, mode]) => {
    if (drawerPinned.value) return
    if (active && mode) {
      if (!tier2Open.value) {
        tier2Mode.value = mode
        tier2Open.value = true
        drawerOpenedByHover.value = true
      } else if (drawerOpenedByHover.value && tier2Mode.value !== mode) {
        tier2Mode.value = mode
      }
      return
    }
    if (drawerOpenedByHover.value) {
      tier2Open.value = false
      drawerOpenedByHover.value = false
    }
  },
)

const handleWorkspaceKeydown = (event: KeyboardEvent) => {
  if (event.key === 'Escape' && tier2Open.value && !drawerPinned.value) {
    closeUnpinnedDrawer()
  }
}

onUnmounted(() => {
  if (copyTimeout) {
    clearTimeout(copyTimeout)
    copyTimeout = null
  }
  if (streamSettleTimer) {
    clearTimeout(streamSettleTimer)
    streamSettleTimer = null
  }
  clearThinkingFallbackTimer()
  cancelProgrammaticScrollFrame()
  if (typeof window !== 'undefined') {
    document.removeEventListener('selectionchange', handleDocSelectionChange)
    window.removeEventListener('keydown', handleWorkspaceKeydown)
  }
  workspaceNavStore.leaveWorkspace()
  unsubscribeOverviewCache?.()
  unsubscribeOverviewCache = null
  unsubscribeWorkspaceProjection?.()
  unsubscribeWorkspaceProjection = null
  isComponentMounted = false
  stopActiveResize()
  stopAllManualOverviews()
  currentSubjectSwitchGen++
  fileSelectionGen++
  stopProcessingRefresh()
  stopBlockReviewClock()
  chatStore.abortStream()
})
</script>

<style scoped>
/* ===== File Processing Alert Banner ===== */
.file-processing-alert-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 16px;
  margin: 10px 16px 0 16px;
  border-radius: 8px;
  background: rgba(216, 92, 92, 0.08);
  border: 1px solid rgba(216, 92, 92, 0.22);
  color: var(--text-primary);
  font-size: 12px;
  flex-shrink: 0;
}
.file-processing-alert-text {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}
.file-processing-alert-badge {
  padding: 2px 6px;
  border-radius: 4px;
  background: rgba(216, 92, 92, 0.16);
  color: #c0392b;
  font-size: 11px;
  font-weight: 600;
  flex-shrink: 0;
}
.file-processing-alert-msg {
  color: var(--text-secondary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.file-processing-alert-btn {
  padding: 4px 10px;
  border-radius: 6px;
  border: 1px solid rgba(216, 92, 92, 0.35);
  background: transparent;
  color: #c0392b;
  cursor: pointer;
  font-size: 12px;
  white-space: nowrap;
  transition: all 0.2s ease;
}
.file-processing-alert-btn:hover:not(:disabled) {
  background: rgba(216, 92, 92, 0.12);
}
.file-processing-alert-btn:disabled {
  opacity: 0.6;
  cursor: not-allowed;
}

/* ===== Root & Themes Overrides ===== */
.workspace-container {
  position: relative;
  display: flex;
  height: 100%;
  width: 100%;
  overflow: hidden;
  background: var(--canvas-bg);
  padding: calc(16px - var(--card-padding-reduction)) calc(20px - var(--card-padding-reduction)) calc(20px - var(--card-padding-reduction));
  gap: calc(14px - var(--layout-gap-reduction));

  /* Unified Minimalist Zen Palette (aligned with Dashboard / SubjectHall / AppHeader / AppSidebar) */
  --canvas-bg: #F7F6F3;
  --surface-card: #FFFFFF;
  --surface-subtle: #F4F3EF;
  --hairline-divider: #F2F1EC;
  --card-border-subtle: #ECEAE4;
  --card-shadow-minimal: 0 1px 3px rgba(0, 0, 0, 0.025);
  --card-shadow-hover: 0 4px 12px rgba(0, 0, 0, 0.05);
  --ink-primary: #2C2E2B;
  --ink-secondary: #5C5B56;
  --ink-muted: #8A8882;
  --color-primary-accent: #6B7B5C;
  --color-primary-accent-hover: #5B6B4D;
  --accent-text-emphasis: #4F6338;
  --color-primary-light: rgba(107, 123, 92, 0.12);
  --color-primary-glow: rgba(107, 123, 92, 0.22);
  --accent-gradient: linear-gradient(135deg, #778866 0%, #6B7B5C 100%);
  --workspace-card-shadow: var(--card-shadow-minimal);

  /* Scope semantic tokens so nested panes stay consistent */
  --color-bg-primary: var(--surface-card);
  --color-bg-secondary: var(--canvas-bg);
  --color-bg-tertiary: var(--surface-subtle);
  --color-bg-card: var(--surface-card);
  --border-subtle: var(--card-border-subtle);
  --text-primary: var(--ink-primary);
  --text-secondary: var(--ink-secondary);
  --text-muted: var(--ink-muted);
}

html.dark .workspace-container {
  --canvas-bg: #181816;
  --surface-card: #22211F;
  --surface-subtle: rgba(255, 255, 255, 0.06);
  --hairline-divider: rgba(255, 255, 255, 0.06);
  --card-border-subtle: rgba(255, 255, 255, 0.07);
  --card-shadow-minimal: 0 1px 3px rgba(0, 0, 0, 0.22);
  --card-shadow-hover: 0 6px 16px rgba(0, 0, 0, 0.34);
  --ink-primary: #ECEAE4;
  --ink-secondary: #C4C1B8;
  --ink-muted: #8E8B83;
  --color-primary-accent: #8B9A6E;
  --color-primary-accent-hover: #9CAB80;
  --accent-text-emphasis: #C5D4B7;
  --color-primary-light: rgba(139, 154, 110, 0.16);
  --color-primary-glow: rgba(139, 154, 110, 0.28);
  --accent-gradient: linear-gradient(135deg, #8E9F70 0%, #768758 100%);
  --workspace-card-shadow: var(--card-shadow-minimal);
}

/* ===== Tier-2 Backdrop & Floating/Pinned Drawer ===== */
.tier2-backdrop {
  position: absolute;
  inset: 0;
  z-index: 24;
  background: rgba(24, 24, 22, 0.16);
  backdrop-filter: blur(2px);
}

.tier2-hover-bridge {
  position: absolute;
  top: 16px;
  left: 0;
  bottom: 20px;
  width: 24px;
  z-index: 29;
  background: transparent;
}

.tier2-drawer {
  height: 100%;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  background: var(--surface-card);
  border-radius: 16px;
  border: 1px solid var(--card-border-subtle);
  box-shadow: var(--card-shadow-minimal);
  overflow: hidden;
  transition: width 0.26s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.22s ease, transform 0.22s ease, border-width 0.22s ease;
  box-sizing: border-box;
}

.tier2-drawer:not(.is-pinned) {
  position: absolute;
  top: 16px;
  left: 20px;
  bottom: 20px;
  height: auto;
  width: 320px;
  max-width: calc(100% - 40px);
  z-index: 30;
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.09), 0 2px 8px rgba(0, 0, 0, 0.04);
}

.tier2-drawer:not(.is-pinned):not(.is-open) {
  transform: translateX(-16px);
  opacity: 0;
  pointer-events: none;
  border-width: 0;
}

.tier2-drawer.is-pinned:not(.is-open) {
  width: 0 !important;
  opacity: 0;
  border-width: 0;
  pointer-events: none;
}

html.dark .tier2-drawer {
  background: var(--surface-card);
  border-color: var(--card-border-subtle);
}

html.dark .tier2-drawer:not(.is-pinned) {
  box-shadow: 0 18px 44px rgba(0, 0, 0, 0.45);
}

.drawer-header-actions {
  display: flex;
  align-items: center;
  gap: 6px;
}

.drawer-pin-btn {
  width: 28px;
  height: 28px;
  border: 1px solid var(--border-subtle, rgba(0, 0, 0, 0.08));
  border-radius: 50%;
  background: transparent;
  color: var(--text-muted);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: all 0.16s ease;
}

.drawer-pin-btn:hover {
  color: var(--text-primary);
  border-color: var(--border-default);
}

.drawer-pin-btn.is-pinned {
  background: var(--color-primary-light);
  border-color: rgba(139, 154, 110, 0.4);
  color: var(--color-primary-accent);
}

.notes-drawer-list {
  flex: 1;
  overflow-y: auto;
  padding: 0 14px 16px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  scrollbar-width: none;
}

.notes-drawer-list::-webkit-scrollbar {
  display: none;
}

.note-drawer-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.drawer-section-label {
  font-size: 11px;
  font-weight: 700;
  color: var(--text-muted);
  padding: 4px 4px 2px;
  letter-spacing: 0.02em;
}

.note-drawer-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 9px 10px;
  border-radius: 10px;
  border: 1px solid transparent;
  background: var(--surface-subtle);
  cursor: pointer;
  transition: all 0.15s ease;
}

.note-drawer-card:hover {
  border-color: var(--card-border-subtle);
  background: #EFEDE8;
}

.note-drawer-card.is-active {
  border-color: rgba(107, 123, 92, 0.35);
  background: var(--color-primary-light);
}

html.dark .note-drawer-card {
  background: var(--surface-subtle);
}

html.dark .note-drawer-card:hover {
  background: rgba(255, 255, 255, 0.08);
}

html.dark .note-drawer-card.is-active {
  background: var(--color-primary-light);
}

.note-drawer-card-main {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.note-drawer-card-title {
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.note-drawer-card-meta {
  display: flex;
  align-items: center;
  gap: 6px;
}

.note-drawer-badge {
  font-size: 10.5px;
  padding: 1px 6px;
  border-radius: 999px;
  background: rgba(120, 120, 114, 0.12);
  color: var(--text-muted);
}

.note-drawer-badge.is-ready {
  background: rgba(139, 154, 110, 0.18);
  color: var(--color-primary-accent);
}

.note-drawer-badge.is-pending,
.note-drawer-badge.is-stale {
  background: rgba(200, 155, 109, 0.18);
  color: #a66f34;
}

.note-drawer-badge.is-generating {
  background: rgba(139, 154, 110, 0.22);
  color: var(--color-primary-accent);
}

.note-drawer-badge.is-error {
  background: rgba(208, 92, 92, 0.14);
  color: #b44343;
}

.note-drawer-time {
  font-size: 11px;
  color: var(--text-muted);
}

.note-drawer-delete {
  flex-shrink: 0;
  width: 24px;
  height: 24px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
}

.note-drawer-delete:hover {
  background: rgba(208, 92, 92, 0.14);
  color: #c24b4b;
}

.note-drawer-empty {
  padding: 12px 10px;
  border-radius: 10px;
  border: 1px dashed var(--border-subtle);
  font-size: 12px;
  color: var(--text-muted);
  text-align: center;
}

.drawer-content { display: flex; flex-direction: column; height: 100%; overflow: hidden; }

.drawer-header {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: calc(20px - var(--card-padding-reduction)) calc(18px - var(--card-padding-reduction)) calc(14px - var(--card-padding-reduction));
  flex-shrink: 0;
}

.drawer-title {
  font-size: calc(13.5px + var(--ui-font-size-adjustment));
  font-weight: 750;
  color: var(--text-primary, #1C1C1A);
  margin: 0;
  letter-spacing: -0.01em;
}

html.dark .drawer-title {
  color: var(--text-primary, #e6dfd8);
}

.drawer-action {
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: 50%;
  background: var(--accent-gradient);
  color: #ffffff;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  box-shadow: 0 2px 8px rgba(139, 154, 110, 0.35);
  transition: transform 0.24s cubic-bezier(0.16, 1, 0.3, 1), box-shadow 0.24s ease, opacity 0.2s ease;
}

.drawer-action:hover {
  transform: rotate(90deg) scale(1.08);
  box-shadow: 0 4px 14px rgba(139, 154, 110, 0.5);
  opacity: 0.95;
}

.drawer-action:active {
  transform: scale(0.92);
  box-shadow: 0 1px 3px rgba(139, 154, 110, 0.25);
}

html.dark .drawer-action {
  background: var(--accent-gradient);
  color: #ffffff;
  box-shadow: 0 2px 8px rgba(139, 154, 110, 0.4);
}

.drawer-list {
  flex: 1;
  overflow-y: auto;
  padding: 0 12px 12px;
  display: flex;
  flex-direction: column;
  gap: 5px;
  scrollbar-width: none;
  -ms-overflow-style: none;
}
.drawer-list::-webkit-scrollbar {
  display: none;
}

.drawer-item {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 14px;
  border-radius: 12px;
  cursor: pointer;
  transition: background-color 0.16s ease, color 0.16s ease;
  position: relative;
  user-select: none;
  background: transparent;
}

.drawer-item:hover {
  background: var(--surface-subtle);
}

html.dark .drawer-item:hover {
  background: rgba(255, 255, 255, 0.06);
}

.drawer-item.is-active {
  background: var(--color-primary-light);
  font-weight: 600;
  color: var(--accent-text-emphasis);
  box-shadow: none;
}

.drawer-item.is-active::before {
  content: '';
  position: absolute;
  left: 0;
  top: 9px;
  bottom: 9px;
  width: 3px;
  background: var(--color-primary-accent);
  border-radius: 1.5px;
}

.drawer-item-body { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
.drawer-item-name { font-size: calc(13.5px + var(--ui-font-size-adjustment)); color: var(--text-primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: flex; align-items: center; }
.drawer-item-meta { font-size: calc(12px + var(--ui-font-size-adjustment)); color: var(--text-muted); font-feature-settings: "tnum"; }

.drawer-item-note,
.drawer-item-delete {
  display: flex;
  flex: none;
  width: 24px;
  height: 24px;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 0;
  border-radius: 6px;
  color: var(--text-muted);
  background: transparent;
  cursor: pointer;
  opacity: 0;
  transition: opacity var(--transition-fast), background var(--transition-fast), color var(--transition-fast);
}

.selection-actions.floating-selection-bubble {
  position: fixed;
  z-index: 100;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 6px 10px;
  border: 0.5px solid rgba(139, 154, 110, 0.28);
  border-radius: var(--radius-full, 9999px);
  background: var(--color-bg-primary, #FFFFFF);
  box-shadow: 0 12px 32px -4px rgba(0, 0, 0, 0.12), 0 4px 12px rgba(139, 154, 110, 0.18);
  backdrop-filter: blur(14px) saturate(180%);
  user-select: none;
  white-space: nowrap;
  pointer-events: auto;
  transition: opacity 0.18s cubic-bezier(0.16, 1, 0.3, 1);
  animation: bubble-spring-pop 0.24s cubic-bezier(0.16, 1, 0.3, 1);
}

@keyframes bubble-spring-pop {
  from { opacity: 0; transform: scale(0.92) translateY(6px); }
  to { opacity: 1; transform: scale(1) translateY(0); }
}

html.dark .selection-actions.floating-selection-bubble {
  background: #1C1E1B;
  border-color: rgba(163, 177, 155, 0.3);
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.55), 0 4px 12px rgba(163, 177, 155, 0.15);
}

.selection-actions .selection-summary {
  color: var(--text-muted);
  font-size: 12px;
  font-weight: 550;
  padding: 0 4px 0 4px;
  font-feature-settings: "tnum";
}

.selection-actions .selection-divider {
  width: 1px;
  height: 14px;
  background: rgba(139, 154, 110, 0.2);
}

html.dark .selection-actions .selection-divider {
  background: color-mix(in srgb, var(--color-primary-accent, #8B9A6E) 8%, rgba(0, 0, 0, 0.03));
  color: var(--text-secondary);
}

.selection-actions .selection-btn {
  border: none;
  border-radius: var(--radius-full, 9999px);
  padding: 5px 12px;
  background: rgba(139, 154, 110, 0.12);
  color: var(--text-primary);
  cursor: pointer;
  font-size: 12px;
  font-weight: 600;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
}

.selection-actions .selection-btn:hover {
  background: var(--color-primary-accent, #8B9A6E);
  color: #FFFFFF;
  transform: translateY(-0.5px);
  box-shadow: 0 2px 8px rgba(139, 154, 110, 0.35);
}

.selection-actions .selection-btn:active {
  transform: scale(0.95);
}

.selection-actions .selection-dismiss {
  border: none;
  border-radius: 50%;
  width: 22px;
  height: 22px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  padding: 0;
  transition: all 0.18s cubic-bezier(0.16, 1, 0.3, 1);
}

.selection-actions .selection-dismiss:hover {
  background: rgba(0, 0, 0, 0.05);
  color: var(--text-primary);
  transform: scale(1.1);
}

html.dark .selection-actions .selection-dismiss:hover {
  background: color-mix(in srgb, var(--color-primary-accent, #8B9A6E) 8%, rgba(0, 0, 0, 0.03));
  color: var(--text-secondary);
}

.selection-bubble-pop-enter-active,
.selection-bubble-pop-leave-active {
  transition: opacity 0.18s cubic-bezier(0.16, 1, 0.3, 1), transform 0.18s cubic-bezier(0.16, 1, 0.3, 1);
}
.selection-bubble-pop-enter-from,
.selection-bubble-pop-leave-to {
  opacity: 0;
  transform: translate(-50%, -85%) scale(0.95);
}

/* ===== Quoted Selection in AI Chat Input ===== */
.chat-selection-quote-card {
  margin-bottom: 8px;
  padding: 8px 12px;
  background: rgba(139, 154, 110, 0.08);
  border: 0.5px solid rgba(139, 154, 110, 0.25);
  border-radius: 12px;
  display: flex;
  flex-direction: column;
  gap: 4px;
  box-shadow: 0 2px 6px rgba(0, 0, 0, 0.02);
  backdrop-filter: blur(8px);
}
.quote-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}
.quote-tag {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 12px;
  font-weight: 600;
  color: var(--color-primary-accent, #8B9A6E);
}
.quote-length {
  font-weight: 400;
  color: var(--text-muted);
  font-size: 12px;
}
.quote-remove-btn {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  border: none;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  padding: 0;
  transition: all var(--transition-fast);
}
.quote-remove-btn:hover {
  background: rgba(0, 0, 0, 0.06);
  color: var(--text-primary);
}
.quote-text {
  font-size: 12px;
  color: var(--text-secondary);
  line-height: 1.5;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  text-overflow: ellipsis;
  word-break: break-all;
}
html.dark .chat-selection-quote-card {
  background: rgba(139, 154, 110, 0.12);
  border-color: rgba(139, 154, 110, 0.3);
}
html.dark .quote-remove-btn:hover {
  background: rgba(255, 255, 255, 0.1);
  color: var(--text-primary);
}

.quote-fade-enter-active,
.quote-fade-leave-active {
  transition: opacity 0.2s cubic-bezier(0.16, 1, 0.3, 1), transform 0.2s cubic-bezier(0.16, 1, 0.3, 1);
}
.quote-fade-enter-from,
.quote-fade-leave-to {
  opacity: 0;
  transform: translateY(4px) scale(0.98);
}

/* Chat bubble quote preview */
.chat-bubble-quote-snippet {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 4px 8px;
  margin-bottom: 6px;
  border-radius: 6px;
  background: color-mix(in srgb, var(--color-primary-accent, #8B9A6E) 8%, rgba(0, 0, 0, 0.03));
  color: var(--text-secondary);
  font-size: 12px;
  line-height: 1.4;
  opacity: 0.9;
}
.chat-bubble-quote-snippet .bubble-quote-bar {
  width: 2px;
  height: 100%;
  min-height: 14px;
  background: var(--color-primary-accent, #8B9A6E);
  border-radius: 1px;
  flex-shrink: 0;
}
.chat-bubble-quote-snippet .bubble-quote-content {
  overflow: hidden;
  text-overflow: ellipsis;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  word-break: break-all;
}

.drawer-item:hover .drawer-item-note,
.drawer-item:hover .drawer-item-delete { opacity: 1; }
.drawer-item-note:focus-visible,
.drawer-item-delete:focus-visible { opacity: 1; outline: 2px solid var(--color-primary-accent); outline-offset: 2px; }
.drawer-item-note:hover { color: var(--color-primary-accent); background: rgba(139, 154, 110, 0.12); }
.drawer-item-delete:hover:not(:disabled) { color: var(--error, #b4534b); background: rgba(239, 68, 68, 0.1); }
.drawer-item-delete:disabled { cursor: wait; opacity: 0.5; }

.drawer-item-actions { display: flex; gap: 4px; opacity: 0; transition: opacity var(--transition-fast); }
.drawer-item:hover .drawer-item-actions { opacity: 1; }

.drawer-item-btn {
  width: 24px;
  height: 24px;
  border: none;
  background: transparent;
  border-radius: 4px;
  cursor: pointer;
  font-size: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background var(--transition-fast);
}

.drawer-item-btn:hover { background: rgba(0, 0, 0, 0.06); }
.drawer-item-btn.danger:hover { background: rgba(239, 68, 68, 0.12); }

.drawer-empty { padding: 32px 16px; text-align: center; color: var(--text-muted); font-size: 12px; display: flex; flex-direction: column; gap: 12px; align-items: center; }

.drawer-file-select { padding: 0 16px 12px; flex-shrink: 0; }
.drawer-select {
  width: 100%;
  background: rgba(255, 255, 255, 0.6);
  border: 0.5px solid var(--border-default);
  border-radius: 6px;
  padding: 6px 10px;
  font-size: 12px;
  color: var(--text-primary);
  outline: none;
  cursor: pointer;
}

.drawer-textarea {
  width: 100%;
  background: rgba(255, 255, 255, 0.6);
  border: 0.5px solid var(--border-default);
  border-radius: 6px;
  padding: 10px 12px;
  font-size: 12px;
  color: var(--text-primary);
  resize: none;
  outline: none;
}

.drawer-primary-btn {
  background: var(--accent-gradient);
  color: white;
  border: none;
  padding: 8px 18px;
  border-radius: var(--radius-md);
  font-size: 12px;
  font-weight: 700;
  cursor: pointer;
  align-self: flex-start;
}

.drawer-primary-btn:hover { opacity: 0.9; }
.drawer-primary-btn:disabled { opacity: 0.5; cursor: not-allowed; }

/* Outline Tree */
.outline-list { padding: 0 10px 10px; }
.outline-chapter { margin-bottom: 6px; }

.outline-chapter-title {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-radius: var(--radius-sm);
  cursor: pointer;
  font-size: 13px;
  font-weight: 700;
  color: var(--text-primary);
  transition: background var(--transition-fast);
}

.outline-chapter-title:hover { background: rgba(255, 255, 255, 0.6); }
.outline-arrow { font-size: 12px; color: var(--text-muted); width: 14px; text-align: center; }

.outline-sections { padding: 2px 0 4px 22px; display: flex; flex-direction: column; gap: 2px; }

.outline-section {
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 6px 8px;
  border-radius: var(--radius-sm);
  transition: background var(--transition-fast);
}

.outline-section:hover { background: rgba(255, 255, 255, 0.5); }
.outline-section-name { font-size: 12px; color: var(--text-secondary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex: 1; min-width: 0; }
.outline-section-actions { display: flex; gap: 4px; opacity: 0; transition: opacity var(--transition-fast); }
.outline-section:hover .outline-section-actions { opacity: 1; }

.outline-btn {
  width: 24px;
  height: 24px;
  border: none;
  background: transparent;
  border-radius: 4px;
  cursor: pointer;
  font-size: 12px;
  display: flex;
  align-items: center;
  justify-content: center;
}

.outline-btn:hover { background: rgba(0, 0, 0, 0.06); }

/* ===== Resizer (Clean visual spacing gap) ===== */
.resizer {
  width: 14px;
  margin: 0 -7px;
  flex-shrink: 0;
  background: transparent;
  position: relative;
  cursor: col-resize;
  z-index: 5;
  transition: background var(--transition-fast);
}

.resizer:hover {
  background: var(--color-primary-light);
  border-radius: 4px;
}

.resizer::before { content: ''; position: absolute; top: 0; bottom: 0; left: -2px; right: -2px; }

/* ===== Center Workspace ===== */
.workspace-center {
  flex: 1;
  height: 100%;
  display: flex;
  flex-direction: column;
  min-width: 0;
  overflow: hidden;
  background: var(--surface-card);
  border-radius: 16px;
  border: 1px solid var(--card-border-subtle);
  box-shadow: var(--card-shadow-minimal);
}

html.dark .workspace-center {
  border: 1px solid var(--card-border-subtle);
}

.center-status-bar {
  height: 48px;
  flex-shrink: 0;
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 0 24px;
  border-bottom: 1px solid var(--hairline-divider);
  background: var(--surface-card);
  position: relative;
  z-index: 2;
  box-shadow: 0 2px 10px rgba(0, 0, 0, 0.02);
}

.status-left, .status-right { display: flex; align-items: center; gap: 10px; }
.status-left { min-width: 0; flex: 1; }
.status-right { flex: none; }
.status-file { font-size: calc(13.5px + var(--ui-font-size-adjustment)); font-weight: 600; color: var(--text-primary); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; display: flex; align-items: center; gap: 6px; }
.status-left .status-file { min-width: 0; }
.status-icon { color: var(--text-muted); opacity: 0.7; }
.status-page { font-size: 12px; color: var(--text-muted); }
.preview-status-controls {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 0;
  border: 0;
  background: transparent;
  box-shadow: none;
}

.preview-control-group {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  padding: 3px 5px;
  border: 1px solid var(--card-border-subtle);
  border-radius: var(--radius-full, 9999px);
  background: var(--surface-subtle);
  box-shadow: none;
}

html.dark .preview-control-group {
  background: var(--surface-subtle);
  border-color: var(--card-border-subtle);
  box-shadow: none;
}

.preview-status-button,
.preview-page-button {
  min-width: 28px;
  height: 28px;
  padding: 0 10px;
  border: 1px solid transparent;
  border-radius: var(--radius-full, 9999px);
  color: var(--text-secondary);
  background: transparent;
  box-shadow: none;
  font-size: 12px;
  font-weight: 650;
  cursor: pointer;
  transition: all 0.16s cubic-bezier(0.16, 1, 0.3, 1);
}

.preview-status-button {
  border-color: transparent;
  background: transparent;
  box-shadow: none;
}

.preview-status-button:hover:not(:disabled) {
  background: rgba(139, 154, 110, 0.16);
  color: var(--color-primary-accent, #8B9A6E);
  transform: translateY(-0.5px);
}

.preview-status-button:active:not(:disabled) {
  transform: scale(0.94);
}

.preview-page-button {
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-subtle);
  box-shadow: none;
  padding: 0 14px;
}

html.dark .preview-page-button {
  background: var(--surface-subtle);
  border-color: var(--card-border-subtle);
}

.preview-page-button:hover:not(:disabled) {
  border-color: var(--color-primary-accent, #8B9A6E);
  background: rgba(139, 154, 110, 0.14);
  color: var(--color-primary-accent, #8B9A6E);
  box-shadow: 0 2px 8px rgba(139, 154, 110, 0.2);
  transform: translateY(-1px);
}

.preview-page-button:active:not(:disabled) {
  transform: scale(0.95);
}
.preview-status-button:focus-visible,
.preview-page-button:focus-visible { outline: 2px solid var(--color-primary-accent, #8B9A6E); outline-offset: 2px; }
.preview-status-button:disabled,
.preview-page-button:disabled {
  cursor: not-allowed;
  border-color: transparent;
  color: var(--text-muted);
  background: transparent;
  box-shadow: none;
  opacity: 0.5;
}
.preview-status-button:disabled {
  border-color: transparent;
  background: transparent;
  box-shadow: none;
}
.preview-status-button-wide {
  min-width: 42px;
  color: var(--color-primary-accent, #8B9A6E);
}
.preview-status-button-wide:hover:not(:disabled) {
  color: #76855B;
  background: rgba(139, 154, 110, 0.18);
}
.preview-status-button-icon { width: 30px; padding: 0; }
.preview-zoom-value,
.preview-rotation-value {
  min-width: 42px;
  color: var(--text-primary);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  font-weight: 700;
  line-height: 28px;
  text-align: center;
}
.preview-rotation-controls { display: inline-flex; align-items: center; gap: 4px; }
.preview-rotation-value { min-width: 34px; color: var(--text-secondary); }
.status-btn {
  background: none;
  border: none;
  font-size: 12px;
  font-weight: 700;
  color: var(--color-primary-accent);
  cursor: pointer;
  padding: 4px 10px;
  border-radius: 6px;
}

.status-btn:hover { background: var(--color-primary-light); }

.center-body {
  flex: 1;
  position: relative;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  background: var(--surface-card);
}

.preview-page-footer {
  display: flex;
  flex: none;
  align-items: center;
  justify-content: center;
  gap: 12px;
  min-height: 48px;
  padding: 6px 0;
  border-top: 1px solid var(--hairline-divider);
  background: var(--surface-card);
  position: relative;
  z-index: 2;
  box-shadow: 0 -2px 10px rgba(0, 0, 0, 0.02);
}
.preview-page-count {
  min-width: 48px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  color: var(--text-secondary);
  font-size: 12px;
  text-align: center;
}
.preview-page-input {
  width: 42px;
  height: 24px;
  padding: 0 4px;
  border: 1px solid rgba(17, 17, 15, 0.14);
  border-radius: 6px;
  background: rgba(247, 246, 243, 0.9);
  color: var(--text-primary);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  text-align: center;
  outline: none;
  transition: border-color 0.16s ease, background-color 0.16s ease;
}
.preview-page-input:focus {
  border-color: #6B7B5C;
  background: #FFFFFF;
}
html.dark .preview-page-input {
  border-color: rgba(255, 255, 255, 0.14);
  background: #2C2B28;
  color: #E5E5E0;
}
html.dark .preview-page-input:focus {
  border-color: #8DA17B;
  background: #22211F;
}

/* Edge Collapse Buttons */
.edge-collapse {
  position: absolute;
  top: 50%;
  transform: translateY(-50%);
  width: 18px;
  height: 36px;
  background: var(--glass-bg);
  border: 1px solid var(--glass-border);
  border-radius: var(--radius-sm);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  opacity: 0;
  transition: opacity var(--transition-fast);
  z-index: 10;
  color: var(--text-secondary);
}

.center-body:hover .edge-collapse { opacity: 0.5; }
.edge-collapse:hover { opacity: 1 !important; }
.edge-left { left: 2px; }
.edge-right { right: 2px; }

/* Skeleton */
.skeleton-screen {
  padding: 24px;
  display: flex;
  flex-direction: column;
  gap: 14px;
  animation: skeletonPulse 1.5s ease-in-out infinite;
}

@keyframes skeletonPulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.4; } }

.skeleton-line { height: 14px; border-radius: 4px; background: rgba(0, 0, 0, 0.06); }
.skeleton-line.w80 { width: 80%; }
.skeleton-line.w60 { width: 60%; }
.skeleton-line.w70 { width: 70%; }
.skeleton-line.w90 { width: 90%; }
.skeleton-block { height: 100px; border-radius: 8px; background: rgba(0, 0, 0, 0.04); }

/* PDF Workspace */
.pdf-workspace {
  flex: 1;
  overflow: hidden;
  background: var(--canvas-bg);
  display: flex;
  flex-direction: column;
}

/* Blocks Workspace */
.blocks-workspace {
  flex: 1;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  min-height: 0;
  padding: 26px 36px 24px;
  background: var(--surface-card);
}

.blocks-top-bar {
  display: flex;
  justify-content: space-between;
  align-items: center;
  margin-bottom: 24px;
  flex-shrink: 0;
  gap: 16px;
}

.blocks-search-wrapper {
  position: relative;
  display: flex;
  align-items: center;
  background: var(--surface-subtle);
  border: 1px solid var(--card-border-subtle);
  border-radius: var(--radius-full, 9999px);
  padding: 8px 16px;
  width: 340px;
  transition: all 0.22s cubic-bezier(0.16, 1, 0.3, 1);
  box-shadow: none;
  box-sizing: border-box;
}

html.dark .blocks-search-wrapper {
  background: var(--surface-subtle);
  border-color: var(--card-border-subtle);
}

.blocks-search-wrapper:focus-within {
  border-color: var(--color-primary-accent);
  background: var(--surface-card);
  box-shadow: 0 0 0 3px rgba(107, 123, 92, 0.14);
}

html.dark .blocks-search-wrapper:focus-within {
  background: #1f1e1c;
  box-shadow: 0 0 0 3.5px rgba(163, 177, 155, 0.22), 0 4px 12px rgba(0, 0, 0, 0.3);
}

.blocks-search-wrapper .search-icon {
  color: var(--text-muted, #7A7A75);
  margin-right: 8px;
  flex-shrink: 0;
  transition: color 0.2s ease;
}

.blocks-search-wrapper:focus-within .search-icon {
  color: var(--color-primary-accent, #8B9A6E);
}

.blocks-search-input {
  background: transparent;
  border: none;
  outline: none;
  font-size: 13px;
  color: var(--text-primary);
  width: 100%;
}

.search-clear-btn {
  background: none;
  border: none;
  color: var(--text-muted);
  cursor: pointer;
  padding: 3px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 50%;
  transition: all 0.15s cubic-bezier(0.16, 1, 0.3, 1);
}

.search-clear-btn:hover {
  color: var(--text-primary);
  transform: scale(1.15);
}

.blocks-bar-actions {
  display: flex;
  align-items: center;
  gap: 14px;
}

.blocks-count-badge {
  display: inline-flex;
  align-items: center;
  font-size: 11.5px;
  font-weight: 600;
  color: var(--color-primary-accent, #8B9A6E);
  background: rgba(139, 154, 110, 0.12);
  border: 1px solid rgba(139, 154, 110, 0.24);
  padding: 3px 12px;
  border-radius: var(--radius-full, 9999px);
  box-shadow: 0 1px 3px rgba(139, 154, 110, 0.08);
}

html.dark .blocks-count-badge {
  color: #B4C4AA;
  background: rgba(163, 177, 155, 0.14);
  border-color: rgba(163, 177, 155, 0.26);
}

.blocks-add-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  background: var(--btn-primary-bg, linear-gradient(135deg, #9EAD80 0%, #8B9A6E 100%));
  border: none;
  font-size: 12.5px;
  font-weight: 650;
  color: #FFFFFF;
  cursor: pointer;
  padding: 7px 18px;
  border-radius: var(--radius-full, 9999px);
  box-shadow: 0 2px 10px -1px rgba(139, 154, 110, 0.35);
  transition: all 0.22s cubic-bezier(0.16, 1, 0.3, 1);
}

.blocks-add-btn .blocks-add-icon {
  transition: transform 0.25s cubic-bezier(0.34, 1.56, 0.64, 1);
}

.blocks-add-btn:hover {
  transform: translateY(-1.5px);
  box-shadow: 0 4px 14px -1px rgba(139, 154, 110, 0.45);
  color: #FFFFFF;
}

.blocks-add-btn:hover .blocks-add-icon {
  transform: rotate(90deg) scale(1.1);
}

.blocks-add-btn:active {
  transform: scale(0.95);
}

.blocks-grid {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  scrollbar-width: none;
  -ms-overflow-style: none;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(290px, 1fr));
  grid-auto-rows: 196px;
  gap: 20px;
  align-content: start;
  padding: 4px 2px 28px 2px;
}
.blocks-grid::-webkit-scrollbar {
  display: none;
}

.block-card {
  position: relative;
  background: var(--canvas-bg);
  border-radius: 16px;
  padding: 16px 18px 14px 18px;
  cursor: pointer;
  transition: all 0.22s cubic-bezier(0.16, 1, 0.3, 1);
  display: flex;
  flex-direction: column;
  height: 190px;
  box-sizing: border-box;
  flex-shrink: 0;
  border: 1px solid var(--card-border-subtle);
  box-shadow: none;
  overflow: hidden;
}

html.dark .block-card {
  background: #292825;
  border-color: var(--card-border-subtle);
  box-shadow: none;
}

.block-card.is-selected {
  border-color: var(--color-primary-accent);
  box-shadow: 0 0 0 1.5px var(--color-primary-accent), var(--card-shadow-minimal);
}

html.dark .block-card.is-selected {
  border-color: rgba(163, 177, 155, 0.7);
  box-shadow: 0 0 0 1.5px rgba(163, 177, 155, 0.7), var(--card-shadow-minimal);
}

.block-card:hover {
  transform: translateY(-2px);
  background: var(--surface-card);
  border-color: rgba(107, 123, 92, 0.38);
  box-shadow: var(--card-shadow-hover);
  z-index: 2;
}

html.dark .block-card:hover {
  background: #2E2D2A;
  border-color: rgba(163, 177, 155, 0.45);
  box-shadow: var(--card-shadow-hover);
}

.block-card-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
  margin-bottom: 8px;
  flex-shrink: 0;
}

.block-title-row {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  flex: 1;
  min-width: 0;
}

.block-title-badge-icon {
  color: var(--text-muted, #7A7A75);
  margin-top: 2px;
  flex-shrink: 0;
  transition: color 0.2s ease, transform 0.2s ease;
}

.block-card:hover .block-title-badge-icon {
  color: var(--color-primary-accent, #8B9A6E);
  transform: scale(1.1);
}

.block-title {
  font-size: 15px;
  font-weight: 650;
  color: var(--text-primary, #1C1C1A);
  margin: 0;
  line-height: 1.35;
  letter-spacing: -0.015em;
  flex: 1;
  min-width: 0;
  display: -webkit-box;
  -webkit-line-clamp: 2;
  line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
  word-break: break-word;
  transition: color 0.2s ease;
}

.block-card:hover .block-title {
  color: var(--color-primary-accent, #8B9A6E);
}

html.dark .block-card:hover .block-title {
  color: #B4C4AA;
}

html.dark .block-title {
  color: var(--text-primary, #E6DFD8);
}

.block-card-hover-actions {
  display: flex;
  align-items: center;
  gap: 5px;
  opacity: 0;
  transform: translateX(4px);
  transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
  flex-shrink: 0;
}

.block-card:hover .block-card-hover-actions {
  opacity: 1;
  transform: translateX(0);
}

.card-action-btn {
  width: 26px;
  height: 26px;
  border-radius: 50%;
  border: 0.5px solid rgba(0, 0, 0, 0.06);
  background: rgba(0, 0, 0, 0.04);
  color: var(--text-secondary, #7A7A75);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
}

html.dark .card-action-btn {
  background: rgba(255, 255, 255, 0.06);
  border-color: rgba(255, 255, 255, 0.08);
  color: #9E9B95;
}

.card-action-btn:hover {
  background: var(--color-primary-accent, #8B9A6E);
  color: #FFFFFF;
  border-color: var(--color-primary-accent, #8B9A6E);
  transform: scale(1.08);
}

.card-action-btn:active {
  transform: scale(0.92);
}

.card-action-btn.is-copied {
  background: rgba(139, 154, 110, 0.18) !important;
  color: var(--color-primary-accent, #8B9A6E) !important;
  border-color: var(--color-primary-accent, #8B9A6E) !important;
}

.copy-success-icon {
  animation: check-bounce 0.24s cubic-bezier(0.16, 1, 0.3, 1);
}

@keyframes check-bounce {
  0% { transform: scale(0.6); }
  60% { transform: scale(1.2); }
  100% { transform: scale(1); }
}

.card-action-btn.danger:hover {
  background: #D14343;
  color: #FFFFFF;
  border-color: #D14343;
}

.block-card-body {
  flex: 1;
  min-height: 0;
  margin-bottom: 8px;
  overflow: hidden;
  position: relative;
}

.block-preview {
  font-size: 13px;
  color: var(--text-secondary, #4A4A45);
  line-height: 1.62;
  margin: 0;
  height: 100%;
  overflow: hidden;
  word-break: break-word;
  position: relative;
  -webkit-mask-image: linear-gradient(to bottom, black 65%, transparent 100%);
  mask-image: linear-gradient(to bottom, black 65%, transparent 100%);
}

.block-preview.empty {
  color: var(--text-muted);
  font-style: italic;
  -webkit-mask-image: none;
  mask-image: none;
}

.block-preview :deep(p) {
  margin: 0 0 4px 0;
}

.block-preview :deep(p:last-child) {
  margin-bottom: 0;
}

.block-preview :deep(strong) {
  color: var(--text-primary);
  font-weight: 650;
}

.block-preview :deep(code) {
  font-family: inherit;
  font-size: 12px;
  padding: 1.5px 5px;
  border-radius: 4px;
  background: rgba(139, 154, 110, 0.10);
  color: var(--color-primary-accent, #8B9A6E);
}

.block-preview :deep(.katex-display-wrapper) {
  margin: 4px 0;
  padding: 2px 6px;
  background: rgba(139, 154, 110, 0.08);
  border-radius: 4px;
  text-align: left;
}

html.dark .block-preview :deep(.katex-display-wrapper) {
  background: rgba(139, 154, 110, 0.12);
}

.block-preview :deep(.katex) {
  font-size: 1.02em;
  line-height: 1.2;
}

html.dark .block-preview {
  color: var(--text-secondary, #C5BDB5);
}

.block-footer {
  display: flex;
  justify-content: space-between;
  align-items: center;
  font-size: 12px;
  color: var(--text-muted, #7A7A75);
  padding-top: 8px;
  border-top: 0.5px solid var(--border-subtle, rgba(0, 0, 0, 0.04));
  gap: 12px;
  flex-shrink: 0;
  margin-top: auto;
}

.block-source-wrapper,
.block-time-wrapper {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

.block-source-wrapper {
  flex: 1;
  min-width: 0;
  background: transparent;
  padding: 0;
  transition: color 0.18s ease;
}

.block-card:hover .block-source-wrapper {
  color: var(--text-secondary, #4A4A45);
}

html.dark .block-card:hover .block-source-wrapper {
  color: var(--text-secondary, #C5BDB5);
}

.block-source-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 空状态下的光环 */
.empty-icon-halo {
  width: 76px;
  height: 76px;
  border-radius: 50%;
  background: rgba(139, 154, 110, 0.10);
  border: 0.5px solid rgba(139, 154, 110, 0.22);
  display: flex;
  align-items: center;
  justify-content: center;
  margin: 0 auto 16px;
  color: var(--color-primary-accent, #8B9A6E);
  box-shadow: 0 8px 24px -4px rgba(139, 154, 110, 0.20), inset 0 2px 6px rgba(255, 255, 255, 0.5);
}

html.dark .empty-icon-halo {
  background: rgba(163, 177, 155, 0.12);
  border-color: rgba(163, 177, 155, 0.24);
  color: #B4C4AA;
  box-shadow: 0 8px 24px -4px rgba(0, 0, 0, 0.4), inset 0 2px 6px rgba(255, 255, 255, 0.05);
}

/* ===== Onboarding (Getting Started) Workspace ===== */
.onboarding-workspace {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 48px 32px;
  overflow-y: auto;
  text-align: center;
  background: var(--surface-card);
}

.onboarding-header {
  margin-bottom: 44px;
  max-width: 640px;
}

.onboarding-emoji {
  display: flex;
  justify-content: center;
  align-items: center;
  margin-bottom: 20px;
}

.onboarding-title {
  font-size: 24px;
  font-weight: 850;
  color: var(--text-primary);
  margin-bottom: 14px;
  letter-spacing: -0.025em;
  line-height: 1.3;
}

.onboarding-subtitle {
  font-size: 14px;
  color: var(--text-secondary);
  line-height: 1.68;
}

.onboarding-drag-capsule {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 10px;
  margin-top: 32px;
  padding: 13px 28px;
  border-radius: var(--radius-full, 9999px);
  background: rgba(139, 154, 110, 0.08);
  color: var(--color-primary-accent, #8B9A6E);
  font-size: 13.5px;
  font-weight: 650;
  border: 1.5px dashed rgba(139, 154, 110, 0.38);
  box-shadow: 0 4px 16px -2px rgba(139, 154, 110, 0.08);
  transition: all 0.25s cubic-bezier(0.16, 1, 0.3, 1);
  cursor: pointer;
}

.onboarding-drag-capsule:hover,
.onboarding-drag-capsule.is-dragover {
  background: rgba(139, 154, 110, 0.15);
  border-color: var(--color-primary-accent, #8B9A6E);
  transform: translateY(-2px);
  box-shadow: 0 8px 24px -4px rgba(139, 154, 110, 0.20);
}

.onboarding-grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 20px;
  width: 100%;
  max-width: 840px;
  margin-top: 10px;
}

.onboarding-card {
  background: var(--canvas-bg);
  border: 1px solid var(--card-border-subtle);
  border-radius: 16px;
  padding: 26px 24px;
  cursor: pointer;
  transition: all 0.25s cubic-bezier(0.16, 1, 0.3, 1);
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 16px;
  box-shadow: var(--card-shadow-minimal);
}

html.dark .onboarding-card {
  background: #292825;
  border-color: var(--card-border-subtle);
  box-shadow: var(--card-shadow-minimal);
}

.onboarding-card:hover {
  transform: translateY(-2.5px);
  background: var(--surface-card);
  border-color: rgba(107, 123, 92, 0.38);
  box-shadow: var(--card-shadow-hover);
}

html.dark .onboarding-card:hover {
  background: #2E2D2A;
}

.onboarding-card-icon {
  font-size: 28px;
  width: 56px;
  height: 56px;
  background: rgba(139, 154, 110, 0.12);
  border: 1px solid rgba(139, 154, 110, 0.24);
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  color: var(--color-primary-accent, #8B9A6E);
  box-shadow: 0 4px 12px -2px rgba(139, 154, 110, 0.2);
  transition: all 0.25s cubic-bezier(0.16, 1, 0.3, 1);
}

.onboarding-card:hover .onboarding-card-icon {
  transform: scale(1.08) rotate(3deg);
  background: rgba(139, 154, 110, 0.18);
}

.onboarding-card-body {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  flex: 1;
}

.onboarding-card-body h4 {
  font-size: 15.5px;
  font-weight: 700;
  color: var(--text-primary);
  margin: 0;
  letter-spacing: -0.015em;
}

.onboarding-card-body p {
  font-size: 13px;
  color: var(--text-secondary);
  line-height: 1.6;
  margin: 0;
}

.onboarding-card-btn {
  margin-top: auto;
  background: rgba(139, 154, 110, 0.12);
  border: 1px solid rgba(139, 154, 110, 0.25);
  color: var(--color-primary-accent, #8B9A6E);
  font-size: 12px;
  font-weight: 650;
  padding: 7px 20px;
  border-radius: var(--radius-full, 9999px);
  cursor: pointer;
  transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
}

.onboarding-card:hover .onboarding-card-btn {
  background: var(--btn-primary-bg, linear-gradient(135deg, #9EAD80 0%, #8B9A6E 100%));
  color: #FFFFFF;
  border-color: transparent;
  box-shadow: 0 2px 8px rgba(139, 154, 110, 0.35);
  transform: translateY(-1px);
}

.onboarding-card-btn:active {
  transform: scale(0.95);
}

/* ===== Right: AI Assistant (Rounded Card) ===== */
.workspace-right {
  position: relative;
  height: 100%;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  background: var(--surface-card);
  border-radius: 16px;
  border: 1px solid var(--card-border-subtle);
  box-shadow: var(--card-shadow-minimal);
  overflow: hidden;
  min-width: 300px;
  max-width: 650px;
  transition: width 0.3s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.3s ease, border-width 0.3s ease;
}

.workspace-right.is-resizing,
.tier2-drawer.is-resizing {
  transition: none !important;
}

.workspace-right:not(.is-open) {
  width: 0 !important;
  opacity: 0;
  border-width: 0;
  pointer-events: none;
}

html.dark .workspace-right {
  background: var(--surface-card);
  border: 1px solid var(--card-border-subtle);
}

.ai-header {
  height: 48px;
  flex-shrink: 0;
  display: flex;
  justify-content: space-between;
  align-items: center;
  padding: 0 16px;
  border-bottom: 1px solid var(--hairline-divider);
  background: var(--surface-card);
}

html.dark .ai-header {
  background: var(--surface-card);
}

.ai-title { font-size: 13px; font-weight: 700; color: var(--text-primary); text-transform: uppercase; letter-spacing: 0.5px; }

.ai-clear {
  background: none;
  border: none;
  font-size: 11px;
  color: var(--text-secondary);
  cursor: pointer;
  padding: 4px 8px;
  border-radius: 4px;
}

.ai-clear:hover { color: var(--text-primary); background: rgba(0, 0, 0, 0.06); }

/* Legacy Chat Welcome Prompts Removed (Now at bottom) */

/* Chat Bubbles & Rows */
.ai-messages {
  flex: 1;
  overflow-y: auto;
  scrollbar-gutter: stable;
  padding: 20px 16px 28px;
  display: flex;
  flex-direction: column;
  gap: 20px;
}

.chat-msg-row {
  display: flex;
  gap: 12px;
  max-width: 92%;
  align-self: flex-start;
  align-items: flex-start;
}

.chat-msg-row.user {
  align-self: flex-end;
  max-width: 80%;
  flex-direction: row;
}

.chat-bubble-wrapper {
  flex: 1;
  min-width: 0;
}

.chat-bubble {
  border-radius: 14px;
  padding: 12px 16px;
  font-size: 14px;
  line-height: 1.68;
  word-break: break-word;
}

.chat-msg-row.user .chat-bubble {
  background: var(--color-bg-card, #ffffff);
  color: var(--text-primary);
  border: 1px solid var(--border-subtle, #e0deda);
  border-radius: 20px 20px 6px 20px;
  padding: 11px 18px;
  font-size: calc(14px + var(--ui-font-size-adjustment));
  line-height: 1.55;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.04);
}

.chat-msg-row.assistant {
  max-width: 100%;
  width: 100%;
  align-items: flex-start;
}

.chat-msg-row.assistant .chat-bubble {
  background: transparent !important;
  border: none !important;
  border-radius: 0 !important;
  padding: 2px 0 14px !important;
  font-size: calc(14.5px + var(--ui-font-size-adjustment));
  line-height: 1.74;
  color: var(--text-primary);
  box-shadow: none !important;
}

.chat-error {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  border: 1px solid rgba(239, 68, 68, 0.3);
  border-radius: 10px;
  background: rgba(239, 68, 68, 0.08);
  color: #b42318;
  font-size: 12px;
}

.chat-error-message {
  min-width: 0;
  overflow-wrap: anywhere;
}

.chat-error-retry {
  flex-shrink: 0;
  border: 1px solid currentColor;
  border-radius: 6px;
  padding: 4px 10px;
  background: transparent;
  color: inherit;
  cursor: pointer;
  font-size: 12px;
}

.chat-error-retry:disabled {
  cursor: default;
  opacity: 0.55;
}

.chat-recover-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 10px 12px;
  border: 1px solid rgba(234, 179, 8, 0.35);
  border-radius: 10px;
  background: rgba(234, 179, 8, 0.08);
  color: #a16207;
  font-size: 12px;
}

html.dark .chat-recover-banner {
  border-color: rgba(234, 179, 8, 0.3);
  background: rgba(234, 179, 8, 0.12);
  color: #facc15;
}

.chat-recover-message {
  min-width: 0;
  overflow-wrap: anywhere;
}

.chat-recover-btn {
  flex-shrink: 0;
  border: 1px solid currentColor;
  border-radius: 6px;
  padding: 4px 10px;
  background: transparent;
  color: inherit;
  cursor: pointer;
  font-size: 12px;
  transition: all 0.2s ease;
}

.chat-recover-btn:hover:not(:disabled) {
  background: rgba(234, 179, 8, 0.15);
}

.chat-recover-btn:disabled {
  cursor: default;
  opacity: 0.55;
}


/* 意图感知磁吸悬浮胶囊：纯白细描边极简样式 */
.chat-scroll-resume-pill {
  position: absolute;
  bottom: 84px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 25;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 32px;
  padding: 0 13px;
  border-radius: 999px;
  background: #ffffff;
  border: 1px solid #eae6dd;
  box-shadow: 0 6px 18px rgba(72, 62, 46, 0.11), 0 2px 5px rgba(72, 62, 46, 0.05);
  color: var(--text-primary);
  font-size: 12px;
  font-weight: 550;
  cursor: pointer;
  user-select: none;
  transition: transform 0.2s cubic-bezier(0.16, 1, 0.3, 1), border-color 0.2s ease, box-shadow 0.2s ease;
}

.chat-scroll-resume-pill:hover {
  border-color: rgba(110, 127, 80, 0.45);
  box-shadow: 0 8px 22px rgba(72, 62, 46, 0.14);
  transform: translateX(-50%) translateY(-2px);
}

html.dark .chat-scroll-resume-pill {
  background: var(--color-bg-card, #232220);
  border-color: rgba(255, 255, 255, 0.14);
  color: var(--text-primary);
}

.resume-pill-pulse-dot {
  width: 6px;
  height: 6px;
  border-radius: 50%;
  background: var(--color-sage-ink, #556b3d);
  animation: resume-dot-pulse 1.4s infinite ease-in-out;
}

@keyframes resume-dot-pulse {
  0%, 100% {
    transform: scale(0.9);
    opacity: 0.5;
  }
  50% {
    transform: scale(1.35);
    opacity: 1;
  }
}

.resume-pill-arrow {
  font-size: 12.5px;
  color: var(--color-sage-dark, #5c6b44);
  font-weight: 700;
}

.resume-pill-text {
  letter-spacing: -0.01em;
  color: var(--text-secondary);
}

.scroll-pill-fade-enter-active,
.scroll-pill-fade-leave-active {
  transition: all 0.22s cubic-bezier(0.16, 1, 0.3, 1);
}

.scroll-pill-fade-enter-from,
.scroll-pill-fade-leave-to {
  opacity: 0;
  transform: translateX(-50%) translateY(8px);
}

.chat-content {
  font-size: 13.5px;
}

/* Avatar styling */
.msg-avatar {
  width: 32px;
  height: 32px;
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 14px;
  font-weight: 700;
  flex-shrink: 0;
}

.ai-avatar {
  background: var(--color-zen-sage);
  color: white;
  box-shadow: 0 2px 8px rgba(163, 177, 155, 0.25);
}

.user-avatar {
  background: var(--color-zen-hairline);
  color: var(--text-primary);
}

.ai-reply :deep(p) { margin-bottom: 10px; }
.ai-reply :deep(p:last-child) { margin-bottom: 0; }
.ai-reply :deep(strong) { color: inherit; font-weight: 700; }
.ai-reply :deep(code) { background: rgba(0, 0, 0, 0.05); padding: 2px 5px; border-radius: 4px; font-size: 12px; font-family: var(--font-family-mono); }
.ai-reply :deep(pre) { background: var(--color-bg-card, #ffffff); color: var(--text-primary); border: 1px solid var(--border-subtle, #e0deda); padding: 12px 14px; border-radius: 10px; overflow-x: auto; margin: 10px 0; font-size: 12.5px; line-height: 1.55; box-shadow: 0 1px 3px rgba(0, 0, 0, 0.02); }
.ai-reply :deep(pre code) { background: transparent; padding: 0; color: inherit; font-size: inherit; font-family: inherit; }
.ai-reply :deep(ul), .ai-reply :deep(ol) { padding-left: 1.55em; margin: 10px 0 12px; list-style-position: outside; }
.ai-reply :deep(li) { margin-bottom: 11px; line-height: 1.75; }
.ai-reply :deep(li:last-child) { margin-bottom: 0; }

.stream-block-cursor-dot {
  display: inline-block;
  width: 8px;
  height: 8px;
  margin-top: 4px;
  border-radius: 50%;
  background-color: rgba(110, 127, 80, 0.78);
  animation: resume-dot-pulse 1.2s ease-in-out infinite;
}

/* Input Area */
.ai-input-area {
  flex-shrink: 0;
  padding: calc(14px - var(--card-padding-reduction)) calc(16px - var(--card-padding-reduction)) calc(16px - var(--card-padding-reduction));
  border-top: 1px solid var(--border-subtle);
  background: var(--color-bg-primary, #F7F2EB);
}

.ai-input-wrapper {
  display: flex;
  align-items: flex-end;
  gap: 10px;
  background: var(--color-bg-card, #ffffff);
  border: 1px solid var(--border-default);
  border-radius: 14px;
  padding: 8px 12px;
  transition: all var(--transition-fast);
  box-shadow: 0 2px 6px -1px rgba(0, 0, 0, 0.03);
}

html.dark .ai-input-wrapper {
  background: var(--color-bg-secondary);
}

.ai-input-wrapper:focus-within {
  border-color: var(--color-primary-accent, #8B9A6E);
  background: var(--color-bg-card, #ffffff);
  box-shadow: 0 0 0 3px rgba(139, 154, 110, 0.18), 0 2px 6px rgba(0, 0, 0, 0.04);
}

.ai-input {
  flex: 1;
  background: transparent;
  border: none;
  outline: none;
  font-size: calc(13.5px + var(--ui-font-size-adjustment));
  color: var(--text-primary);
  font-family: inherit;
  line-height: 1.55;
  resize: none;
  min-height: 24px;
  max-height: 160px;
  padding: 4px 0;
}

.ai-input::placeholder { color: var(--text-muted); }

.ai-send-btn {
  width: 34px;
  height: 34px;
  border: none;
  background: rgba(139, 154, 110, 0.12);
  border-radius: 50%;
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  color: var(--text-muted);
  transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1);
  flex-shrink: 0;
}

.ai-send-btn.is-ready {
  background: var(--btn-primary-bg, linear-gradient(135deg, #9EAD80 0%, #8B9A6E 100%));
  color: #ffffff;
  box-shadow: 0 2px 8px rgba(139, 154, 110, 0.4);
}
.ai-send-btn.is-ready:hover {
  transform: scale(1.06);
  background: #76855B;
  box-shadow: 0 4px 14px rgba(139, 154, 110, 0.55);
}
.ai-send-btn.is-stopping {
  background: #556b3d;
  color: #ffffff;
  box-shadow: 0 2px 8px rgba(85, 107, 61, 0.28);
}
.ai-send-btn.is-stopping:hover {
  transform: scale(1.04);
  background: #485c33;
}
.ai-stop-square {
  width: 10px;
  height: 10px;
  border-radius: 2.5px;
  background-color: #ffffff;
}
.ai-send-btn:disabled {
  cursor: not-allowed;
  opacity: 0.5;
}

/* ===== AI Refine Overlay ===== */
.refine-overlay {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.4);
  backdrop-filter: blur(4px);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 1100;
}

.refine-fade-enter-active,
.refine-fade-leave-active {
  transition: opacity 0.22s ease;
}

.refine-fade-enter-active .refine-card,
.refine-fade-leave-active .refine-card {
  transition: transform 0.22s cubic-bezier(0.16, 1, 0.3, 1), opacity 0.22s ease;
  will-change: transform, opacity;
}

.refine-fade-enter-from,
.refine-fade-leave-to {
  opacity: 0;
}

.refine-fade-enter-from .refine-card {
  transform: scale(0.94);
  opacity: 0;
}

.refine-fade-leave-to .refine-card {
  transform: scale(0.96);
  opacity: 0;
}


.refine-card {
  background: var(--glass-bg);
  border: 1px solid var(--glass-border);
  border-radius: var(--radius-xl);
  padding: 32px;
  width: 300px;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 16px;
}

.refine-spinner {
  width: 28px;
  height: 28px;
  border: 3px solid rgba(255, 255, 255, 0.1);
  border-top-color: var(--color-primary-accent);
  border-radius: 50%;
  animation: spin 1s linear infinite;
}

@keyframes spin { to { transform: rotate(360deg); } }
.refine-text { font-size: 13.5px; font-weight: 700; color: var(--text-primary); }
.loading-spinner { display: inline-block; width: 12px; height: 12px; border: 2px solid rgba(255,255,255,0.3); border-top-color: white; border-radius: 50%; animation: spin 0.8s linear infinite; }

/* ===== Modals ===== */
.modal-overlay { position: fixed; inset: 0; background: rgba(0,0,0,0.4); backdrop-filter: blur(4px); z-index: 1000; }

.modal-tags { display: flex; align-items: center; gap: 8px; }
.modal-tag { font-size: 11px; padding: 4px 12px; border-radius: 999px; color: var(--text-primary); font-weight: 600; border: 1px solid var(--border-default); box-shadow: 0 2px 4px rgba(0,0,0,0.02); }
.modal-source-tag { font-size: 11.5px; color: var(--text-muted); font-weight: 500; }
.block-read-header { display: flex; flex-direction: column; gap: 12px; }
.modal-title { font-size: 22px; font-weight: 800; color: var(--text-primary); margin: 0; letter-spacing: -0.5px; line-height: 1.3; }
.modal-meta-row { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
.modal-time-badge { display: inline-flex; align-items: center; font-size: 11.5px; font-weight: 600; color: var(--text-secondary); background: var(--color-bg-tertiary, #FAF7F2); padding: 4px 12px; border-radius: 999px; border: 1px solid var(--border-default); }
.modal-divider { height: 1px; background: linear-gradient(90deg, transparent, var(--border-subtle) 15%, var(--border-subtle) 85%, transparent); margin: 20px 0; border: none; }
.modal-content { font-size: 14.5px; color: var(--text-secondary); line-height: 1.8; }

/* ===== Subject summary & outline prototype ===== */
.outline-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 16px 14px 12px;
  flex-shrink: 0;
  border-bottom: 1px solid var(--border-subtle, rgba(0, 0, 0, 0.05));
  margin-bottom: 10px;
}
.outline-header .drawer-title {
  font-size: 13.5px;
  font-weight: 700;
  color: var(--text-primary);
  margin: 0;
  letter-spacing: 0.3px;
  flex-shrink: 0;
}
.outline-header-left {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
}
.outline-header-hint-capsule {
  display: inline-flex;
  align-items: center;
  gap: 4.5px;
  padding: 1.5px 7.5px;
  border-radius: 999px;
  background: rgba(125, 147, 114, 0.1);
  border: 1px solid rgba(125, 147, 114, 0.25);
  color: var(--color-primary-accent);
  font-size: 10px;
  font-weight: 550;
  white-space: nowrap;
  line-height: 1.2;
  user-select: none;
  min-width: 0;
  flex-shrink: 1;
}
.hint-dot {
  width: 4.5px;
  height: 4.5px;
  border-radius: 50%;
  background: var(--color-primary-accent);
  box-shadow: 0 0 5px rgba(125, 147, 114, 0.55);
  flex-shrink: 0;
  animation: hint-dot-pulse 2.2s ease-in-out infinite alternate;
}
@keyframes hint-dot-pulse {
  0% {
    transform: scale(0.85);
    opacity: 0.65;
    box-shadow: 0 0 3px rgba(125, 147, 114, 0.35);
  }
  100% {
    transform: scale(1.18);
    opacity: 1;
    box-shadow: 0 0 7px rgba(125, 147, 114, 0.75);
  }
}
.hint-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.hint-capsule-fade-enter-active {
  transition: opacity 0.32s cubic-bezier(0.16, 1, 0.3, 1), transform 0.32s cubic-bezier(0.34, 1.56, 0.64, 1);
}
.hint-capsule-fade-leave-active {
  transition: opacity 0.2s cubic-bezier(0.16, 1, 0.3, 1), transform 0.2s cubic-bezier(0.16, 1, 0.3, 1);
}
.hint-capsule-fade-enter-from {
  opacity: 0;
  transform: translateX(-6px) scale(0.88);
}
.hint-capsule-fade-leave-to {
  opacity: 0;
  transform: translateX(-3px) scale(0.94);
}
.outline-header-actions { display: flex; align-items: center; gap: 8px; flex-shrink: 0; }
.outline-add-button {
  position: relative;
  width: 27px;
  height: 27px;
  border: 0;
  border-radius: 50%;
  background: var(--bg-modifier-hover, rgba(0, 0, 0, 0.07));
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  overflow: visible;
  padding: 0;
  box-shadow: 0 2px 8px rgba(139, 154, 110, 0.35);
  transition: transform 0.22s cubic-bezier(0.16, 1, 0.3, 1), box-shadow 0.25s ease, background 0.25s ease;
}
.outline-add-button::before {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: 50%;
  background: var(--btn-primary-bg, linear-gradient(135deg, #9EAD80 0%, #8B9A6E 100%));
  opacity: 1;
  transform: scale(1);
  transition: opacity 0.28s cubic-bezier(0.2, 0, 0, 1), transform 0.28s cubic-bezier(0.2, 0, 0, 1);
  z-index: 1;
}
.outline-add-button::after {
  content: '';
  position: absolute;
  inset: -3px;
  border-radius: 50%;
  border: 1.5px solid rgba(139, 154, 110, 0.4);
  box-shadow: 0 0 10px rgba(139, 154, 110, 0.3);
  opacity: 0;
  transform: scale(0.8);
  pointer-events: none;
  transition: opacity 0.3s cubic-bezier(0.16, 1, 0.3, 1), transform 0.35s cubic-bezier(0.34, 1.56, 0.64, 1);
  z-index: 0;
}
.outline-add-button:hover {
  transform: scale(1.06);
  box-shadow: 0 4px 14px rgba(139, 154, 110, 0.5);
}
.outline-add-button:active {
  transform: scale(0.96);
}
.outline-add-icon {
  position: relative;
  z-index: 2;
  color: #ffffff;
  display: flex;
  align-items: center;
  justify-content: center;
  transform: rotate(0deg);
  transform-origin: 50% 50%;
  transition: transform 0.32s cubic-bezier(0.34, 1.56, 0.64, 1), color 0.25s ease;
}
.outline-add-button.is-active {
  box-shadow: none;
  background: var(--bg-modifier-hover, rgba(0, 0, 0, 0.08));
}
.outline-add-button.is-active::before {
  opacity: 0;
  transform: scale(0.82);
}
.outline-add-button.is-active::after {
  opacity: 1;
  transform: scale(1);
  animation: outline-button-pulse 2.6s ease-in-out infinite alternate;
}
.outline-add-button.is-active:hover {
  background: rgba(0, 0, 0, 0.12);
  box-shadow: none;
}
.outline-add-button.is-active .outline-add-icon {
  transform: rotate(45deg);
  color: var(--text-muted, #767676);
}
@keyframes outline-button-pulse {
  0% {
    box-shadow: 0 0 5px rgba(125, 147, 114, 0.25), 0 0 1px rgba(125, 147, 114, 0.3);
    border-color: rgba(125, 147, 114, 0.3);
  }
  100% {
    box-shadow: 0 0 14px rgba(125, 147, 114, 0.55), 0 0 2px rgba(125, 147, 114, 0.5);
    border-color: rgba(125, 147, 114, 0.65);
  }
}
.composer-markdown-editor {
  width: 100%;
  min-height: 120px;
  padding: 8px 10px;
  font-family: inherit;
  font-size: 11.5px;
  line-height: 1.6;
  border: 1px solid var(--border-subtle);
  border-radius: 6px;
  background: var(--bg-modifier-hover);
  color: var(--text-primary);
  resize: vertical;
  box-sizing: border-box;
}
.composer-markdown-editor:focus {
  outline: none;
  border-color: var(--color-primary-accent);
}
.outline-composer, .outline-overview-list { padding: 0 0 14px; overflow-y: auto; scrollbar-width: none; -ms-overflow-style: none; }
.outline-composer::-webkit-scrollbar, .outline-overview-list::-webkit-scrollbar { display: none; }

/* ===== 大纲编排卡片与头部样式 ===== */
.subject-overview-wrapper {
  padding: 0 10px;
  margin-bottom: 10px;
}
.file-outline-composer-list {
  display: grid;
  gap: 10px;
  padding: 0 10px 14px;
}
.file-overview-wrapper {
  min-width: 0;
}
.file-outline.subject-overview.is-editing,
.file-outline.file-overview.is-editing {
  position: relative;
  border: 1px solid var(--border-subtle);
  border-radius: 11px;
  background: var(--color-bg-tertiary, #FAF7F2);
  overflow: hidden;
  box-shadow: 0 4px 14px -2px rgba(0, 0, 0, 0.04), 0 2px 6px -1px rgba(0, 0, 0, 0.02);
  transition: border-color 0.2s ease, box-shadow 0.2s ease;
}
.file-outline.subject-overview.is-editing {
  border-width: 1.5px;
  border-color: rgba(139, 154, 110, 0.4);
}
.file-outline.subject-overview.is-editing:hover,
.file-outline.file-overview.is-editing:hover {
  border-color: var(--color-primary-accent, #8B9A6E);
  box-shadow: 0 8px 20px -3px rgba(0, 0, 0, 0.06), 0 3px 8px -1px rgba(139, 154, 110, 0.12);
}
.file-outline.file-overview.is-editing.is-selected {
  border-color: var(--color-primary-accent, #8B9A6E);
  box-shadow: 0 0 0 1px rgba(139, 154, 110, 0.35), 0 8px 20px -3px rgba(139, 154, 110, 0.14);
}
.composer-file-empty-box {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  padding: 16px 10px;
  margin: 4px 0;
  background: var(--color-bg-tertiary, #FAF7F2);
  border-radius: 8px;
  border: 1px dashed var(--border-subtle);
}
.composer-file-empty-box .empty-hint {
  font-size: 11px;
  color: var(--text-muted);
}
.file-outline__header {
  display: flex !important;
  align-items: center !important;
  justify-content: space-between !important;
  gap: 6px !important;
  padding: 6px 10px !important;
  background: var(--color-bg-tertiary, #FAF7F2) !important;
  border-bottom: 1px solid var(--border-subtle) !important;
  box-sizing: border-box !important;
  flex-wrap: nowrap !important;
  min-width: 0 !important;
  width: 100% !important;
}
.file-outline__header.subject-overview__header {
  background: var(--color-bg-tertiary, #FAF7F2) !important;
  border-bottom: 1px solid var(--border-subtle) !important;
}
.overview-collapse-btn {
  width: 20px;
  height: 20px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  flex-shrink: 0;
  padding: 0;
  margin-right: 1px;
  transition: background 0.15s ease, color 0.15s ease;
}
.overview-collapse-btn:hover {
  background: var(--bg-modifier-hover);
  color: var(--text-primary);
}
.file-outline__name {
  display: flex !important;
  align-items: center !important;
  gap: 6px !important;
  min-width: 0 !important;
  flex: 1 !important;
  overflow: hidden !important;
  border: 0 !important;
  background: transparent !important;
  padding: 2px 4px !important;
  border-radius: 6px !important;
  text-align: left !important;
  cursor: pointer !important;
  transition: background 0.15s ease, color 0.15s ease !important;
}
.file-outline__name:hover {
  background: rgba(125, 147, 114, 0.08) !important;
}
.file-outline.is-selected .file-outline__name {
  color: var(--color-primary-accent) !important;
}
.subject-icon {
  color: var(--color-primary-accent) !important;
  flex-shrink: 0 !important;
}
.subject-overview-title {
  font-size: 12px !important;
  font-weight: 650 !important;
  color: var(--text-primary) !important;
  white-space: nowrap !important;
  overflow: hidden !important;
  text-overflow: ellipsis !important;
  line-height: 1.2 !important;
}
.composer-mode-badge {
  flex-shrink: 0 !important;
  display: inline-flex !important;
  align-items: center !important;
  padding: 1px 5px !important;
  border-radius: 999px !important;
  background: rgba(125, 147, 114, 0.14) !important;
  border: 1px solid rgba(125, 147, 114, 0.22) !important;
  color: var(--color-primary-accent) !important;
  font-size: 9.5px !important;
  font-weight: 600 !important;
  line-height: 1.2 !important;
  user-select: none !important;
  white-space: nowrap !important;
}
.file-outline__actions {
  flex-shrink: 0 !important;
  display: flex !important;
  align-items: center !important;
  gap: 4px !important;
}
.subject-overview__body {
  padding: 6px 8px 10px;
  display: grid;
  gap: 6px;
}
.composer-capsule-btn {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 2.5px 8px;
  border: 1px solid var(--border-default);
  border-radius: 999px;
  background: var(--bg-secondary);
  color: var(--text-secondary);
  font-size: 10.5px;
  font-weight: 550;
  cursor: pointer;
  white-space: nowrap;
  transition: all 0.15s ease;
  user-select: none;
}
.composer-capsule-btn:hover:not(:disabled) {
  border-color: var(--color-primary-accent);
  color: var(--color-primary-accent);
  background: var(--bg-modifier-hover);
}
.composer-capsule-btn.is-primary {
  background: var(--color-primary-accent);
  color: #ffffff;
  border-color: transparent;
  box-shadow: 0 1px 4px rgba(125, 147, 114, 0.35);
}
.composer-capsule-btn.is-primary:hover:not(:disabled) {
  filter: brightness(1.08);
  transform: translateY(-1px);
}
.composer-capsule-btn:disabled {
  opacity: 0.55;
  cursor: wait;
}
.summary-markdown { color: var(--text-secondary); line-height: 1.85; font-size: 14.5px; word-break: break-word; }
.summary-markdown :deep(h1), .summary-markdown :deep(h2), .summary-markdown :deep(h3), .summary-markdown :deep(h4) { color: var(--text-primary); font-weight: 700; margin: 1.5em 0 0.5em; line-height: 1.3; }
.summary-markdown :deep(h1) { font-size: 1.5em; border-bottom: 0.5px solid var(--border-default); padding-bottom: 0.3em; }
.summary-markdown :deep(h2) { font-size: 1.25em; margin: 2em 0 1em; padding-bottom: 8px; border-bottom: 0.5px solid rgba(0,0,0,0.04); }
.summary-markdown :deep(h3) { font-size: 1.1em; margin: 1.5em 0 1em; }
.summary-markdown :deep(p) { margin-bottom: 16px; }
.summary-markdown :deep(ul), .summary-markdown :deep(ol) { margin: 0 0 16px 0; padding-left: 24px; }
.summary-markdown :deep(li) { margin-bottom: 6px; }
.summary-markdown :deep(li::marker) { color: var(--text-muted); }
.summary-markdown :deep(blockquote) { margin: 0 0 16px; padding: 12px 16px; border-left: 3px solid #8B9A6E; background: rgba(139, 154, 110, 0.08); border-radius: 0 8px 8px 0; color: var(--text-muted); font-style: italic; }
.summary-markdown :deep(pre) { background: #1C1C1A; padding: 16px; border-radius: 12px; overflow-x: auto; margin-bottom: 16px; border: 0.5px solid rgba(0,0,0,0.1); box-shadow: 0 4px 12px rgba(0,0,0,0.05); }
.summary-markdown :deep(code) { font-family: var(--font-family-mono); font-size: 13px; background: rgba(0,0,0,0.04); padding: 3px 6px; border-radius: 6px; color: #8B9A6E; font-weight: 500; }
.summary-markdown :deep(pre code) { background: transparent; padding: 0; color: #E6E6E4; font-weight: 400; font-size: 13.5px; }
.summary-markdown :deep(a) { color: #8B9A6E; text-decoration: none; border-bottom: 0.5px solid transparent; transition: all 0.2s; }
.summary-markdown :deep(a:hover) { border-bottom-color: #8B9A6E; }
.summary-markdown :deep(img) { max-width: 100%; border-radius: 12px; margin: 16px 0; box-shadow: 0 4px 16px rgba(0,0,0,0.06); }
.summary-markdown :deep(table) { width: 100%; border-collapse: collapse; margin-bottom: 16px; border-radius: 8px; overflow: hidden; box-shadow: 0 2px 8px rgba(0,0,0,0.02); }
.summary-markdown :deep(th), .summary-markdown :deep(td) { padding: 10px 14px; border: 0.5px solid var(--border-subtle); text-align: left; }
.summary-markdown :deep(th) { background: rgba(0,0,0,0.02); font-weight: 600; color: var(--text-primary); }

html.dark .summary-markdown :deep(h2) { border-color: rgba(255,255,255,0.04); }

/* ===== Refined Zen Minimalist AI Visual Language (PC) ===== */
.ai-header { position: relative; justify-content: space-between; background: var(--surface-card); backdrop-filter: none; border-bottom: 1px solid var(--hairline-divider); z-index: 10; height: 48px; padding: 0 16px; }
.ai-model-switch.ai-file-switch { display: flex; align-items: center; gap: 8px; border: 1px solid var(--card-border-subtle); background: var(--surface-subtle); color: var(--text-secondary); font-weight: 600; cursor: pointer; padding: 6px 14px; border-radius: 999px; transition: all 0.2s; font-size: 12.5px; box-shadow: none; max-width: 210px; }
.ai-model-switch.ai-file-switch:hover { background: var(--color-primary-light); border-color: rgba(107, 123, 92, 0.38); color: var(--color-primary-accent); box-shadow: none; transform: translateY(-0.5px); }
.ai-file-switch .model-icon-top { display: flex; align-items: center; color: var(--color-primary-accent); flex-shrink: 0; }
.ai-file-switch .model-text { font-size: 12.5px; font-weight: 600; color: var(--text-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 130px; }
.chevron-icon { transition: transform 0.2s; opacity: 0.6; flex-shrink: 0; }
.chevron-icon.is-rotated { transform: rotate(180deg); opacity: 1; }
.ai-model-menu.ai-file-menu { position: absolute; top: 54px; left: 16px; z-index: 10; min-width: 240px; max-width: 300px; max-height: 380px; overflow-y: auto; padding: 8px; background: var(--surface-card); border: 1px solid var(--card-border-subtle); border-radius: 14px; box-shadow: 0 12px 32px rgba(0, 0, 0, 0.08), 0 2px 8px rgba(0, 0, 0, 0.04); display: flex; flex-direction: column; gap: 3px; }
html.dark .ai-model-menu.ai-file-menu { background: #292825; border-color: rgba(255, 255, 255, 0.09); box-shadow: 0 12px 32px rgba(0, 0, 0, 0.38); }
.ai-menu-section-header { display: flex; justify-content: space-between; align-items: center; font-size: 12px; font-weight: 700; color: var(--text-muted); padding: 6px 10px 4px; letter-spacing: 0.5px; text-transform: uppercase; }
.ai-menu-header-count { font-size: 12px; color: var(--color-primary-accent); font-weight: 600; text-transform: none; }
.ai-menu-divider { height: 0.5px; background: var(--border-subtle); margin: 4px 6px; }
.mini-menu-item { position: relative; display: flex; align-items: center; gap: 10px; padding: 8px 12px 8px 14px; border-radius: 8px; cursor: pointer; transition: all 0.15s ease; user-select: none; }
.mini-menu-item:hover { background: rgba(0, 0, 0, 0.04); }
html.dark .mini-menu-item:hover { background: rgba(255, 255, 255, 0.04); }
.mini-menu-item.is-active { background: var(--color-primary-light); color: var(--color-primary-accent); font-weight: 700; }
.mini-menu-item.is-active::before { content: ''; position: absolute; left: 0; top: 6px; bottom: 6px; width: 3px; background: var(--color-primary-accent); border-radius: 1.5px; }
.mini-menu-icon { font-size: 16px; color: var(--text-muted); display: flex; align-items: center; justify-content: center; width: 18px; flex-shrink: 0; transition: color 0.15s; }
.mini-menu-item.is-active .mini-menu-icon { color: var(--color-primary-accent); }
.mini-menu-text { display: flex; flex-direction: column; gap: 1px; flex: 1; min-width: 0; }
.mini-menu-label-row { display: flex; align-items: center; gap: 6px; min-width: 0; }
.mini-menu-label { font-size: 12.5px; font-weight: 500; color: var(--text-primary); line-height: 1.25; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; min-width: 0; }
.mini-menu-current-tag { font-size: 12px; font-weight: 600; padding: 1px 5px; border-radius: 4px; background: rgba(107, 123, 92, 0.15); color: var(--color-primary-accent); line-height: 1.2; flex-shrink: 0; }
.mini-menu-item.is-active .mini-menu-current-tag { background: var(--color-primary-accent); color: #fff; }
.mini-menu-item.is-active .mini-menu-label { color: var(--color-primary-accent); font-weight: 700; }
.mini-menu-desc { font-size: 12px; color: var(--text-muted); line-height: 1.2; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.mini-menu-item.is-active .mini-menu-desc { color: var(--color-primary-accent); opacity: 0.8; }
.ai-clear { width: 30px; height: 30px; display: flex; align-items: center; justify-content: center; padding: 0; border-radius: 50%; border: 1px solid var(--card-border-subtle); background: var(--surface-subtle); color: var(--text-secondary); cursor: pointer; box-shadow: none; transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1); }
.ai-clear svg { stroke: currentColor; }
.ai-clear:hover { background: var(--color-primary-light); border-color: rgba(107, 123, 92, 0.38); color: var(--color-primary-accent); box-shadow: none; transform: rotate(-30deg); }

.ai-welcome { flex: 1; min-height: 0; display: flex; flex-direction: column; justify-content: center; align-items: stretch; padding: 20px 20px 24px; animation: ai-fade-in 0.4s ease-out; width: 100%; box-sizing: border-box; }
.ai-welcome-inner { width: 100%; display: flex; flex-direction: column; align-items: stretch; gap: 18px; }
.welcome-hero { display: flex; flex-direction: column; align-items: flex-start; text-align: left; gap: 6px; }
.welcome-title { font-size: calc(22px + var(--ui-font-size-adjustment)); font-weight: 700; color: var(--text-primary); margin: 0; letter-spacing: -0.025em; line-height: 1.25; }
.welcome-subtitle { font-size: calc(12.5px + var(--ui-font-size-adjustment)); font-weight: 400; color: var(--text-muted); margin: 0; line-height: 1.45; word-break: break-word; }
.starter-cards { display: flex; flex-direction: column; gap: 10px; width: 100%; box-sizing: border-box; }
.starter-card { display: flex; flex-direction: column; align-items: flex-start; text-align: left; gap: 4px; width: 100%; padding: 13px 15px; border-radius: 12px; background: var(--canvas-bg); border: 1px solid var(--card-border-subtle); box-shadow: none; cursor: pointer; transition: transform 0.14s cubic-bezier(0.16, 1, 0.3, 1), background-color 0.16s ease, border-color 0.16s ease, box-shadow 0.16s ease; box-sizing: border-box; }
.starter-card:hover { background: var(--surface-card); border-color: rgba(107, 123, 92, 0.35); box-shadow: var(--card-shadow-hover); transform: translateY(-1px); }
.starter-card:active { transform: scale(0.988); }
.starter-card-title { font-size: calc(14px + var(--ui-font-size-adjustment)); font-weight: 700; color: var(--text-primary); line-height: 1.38; letter-spacing: -0.015em; }
.starter-card-hint { font-size: calc(12px + var(--ui-font-size-adjustment)); font-weight: 400; color: var(--text-muted); line-height: 1.45; }

.assistant-spark-avatar { width: 34px; height: 34px; border: 1px solid var(--card-border-subtle); border-radius: 50%; display: grid; place-items: center; background: var(--surface-subtle); flex: 0 0 auto; box-shadow: none; }
.assistant-spark-avatar svg { width: 20px; height: 20px; }
.chat-msg-row.user .chat-bubble { background: var(--surface-subtle); color: var(--text-primary); border: 1px solid var(--card-border-subtle); border-radius: 20px 20px 6px 20px; padding: 11px 18px; font-size: calc(14px + var(--ui-font-size-adjustment)); line-height: 1.55; box-shadow: none; }
.chat-msg-row.assistant .chat-bubble { background: transparent; border: none; border-radius: 0; padding: 2px 0 14px; font-size: calc(14.5px + var(--ui-font-size-adjustment)); line-height: 1.74; color: var(--text-primary); box-shadow: none; }

.ai-input-area { padding: calc(14px - var(--card-padding-reduction)) calc(18px - var(--card-padding-reduction)) calc(18px - var(--card-padding-reduction)); background: transparent; border-top: none; width: 100%; box-sizing: border-box; }
.ai-chat-capsule { display: flex; align-items: flex-end; width: 100%; box-sizing: border-box; min-height: 50px; border-radius: 26px; padding: 6px 6px 6px 18px; gap: 10px; background: var(--canvas-bg); border: 1px solid var(--card-border-subtle); box-shadow: none; transition: all 0.22s cubic-bezier(0.16, 1, 0.3, 1); }
.ai-chat-capsule:focus-within { background: var(--surface-card); border-color: var(--color-primary-accent); box-shadow: 0 0 0 3px rgba(107, 123, 92, 0.14); transform: none; }
.ai-input { flex: 1; background: transparent; font-size: calc(14px + var(--ui-font-size-adjustment)); line-height: 1.5; padding: 6px 0; color: var(--text-primary); border: none; outline: none; resize: none; overflow-y: auto; }
.ai-input::placeholder { color: var(--text-muted); }
.ai-send-btn { width: 36px; height: 36px; border-radius: 50%; transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1); flex-shrink: 0; background: var(--surface-card); border: 1px solid var(--card-border-subtle); color: var(--color-primary-accent); display: flex; align-items: center; justify-content: center; cursor: pointer; }
.ai-send-btn.is-ready { background: var(--btn-primary-bg, linear-gradient(135deg, #778866 0%, #6B7B5C 100%)) !important; color: #fff !important; box-shadow: 0 2px 8px rgba(107, 123, 92, 0.35) !important; }
.ai-send-btn.is-ready:hover { transform: scale(1.06); background: #5B6B4D !important; box-shadow: 0 4px 12px rgba(107, 123, 92, 0.45) !important; }

.ai-typing-dots { display: flex; align-items: center; gap: 6px; min-height: 24px; padding: 4px 6px; }
.ai-typing-dot { width: 6px; height: 6px; border-radius: 50%; background: var(--text-muted); animation: ai-dot-bounce 1.4s ease-in-out infinite both; }
.ai-typing-dot:nth-child(1) { animation-delay: -.32s; }
.ai-typing-dot:nth-child(2) { animation-delay: -.16s; }


html.dark .ai-header { background: var(--surface-card); border-color: var(--hairline-divider); }
html.dark .ai-model-menu, html.dark .assistant-spark-avatar { background: #292825; border-color: rgba(255, 255, 255, 0.08); }
html.dark .ai-chat-capsule { background: #1B1A18; border-color: rgba(255, 255, 255, 0.09); }
html.dark .ai-chat-capsule:focus-within { background: #262523; border-color: var(--color-primary-accent); }
html.dark .chat-msg-row.user .chat-bubble { background: #2C2B28 !important; color: var(--text-primary, #ECEAE4) !important; border-color: var(--card-border-subtle) !important; }
html.dark .chat-msg-row.assistant .chat-bubble { background: transparent !important; border: none !important; }
html.dark .ai-reply :deep(pre) { background: #232220; border-color: rgba(255, 255, 255, 0.08); color: #e6e4df; }
html.dark .starter-card { background: rgba(255, 255, 255, 0.04); border-color: var(--card-border-subtle); box-shadow: none; }
html.dark .starter-card:hover { background: rgba(139, 154, 110, 0.14); border-color: rgba(139, 154, 110, 0.42); box-shadow: var(--card-shadow-hover); }
html.dark .welcome-title { color: #FFFFFF; }

html.dark .outline-overview-chapter strong { border-color: rgba(255,255,255,0.04); }
html.dark .outline-section-title::before { background: rgba(255,255,255,0.15); }
html.dark .outline-file-link { background: rgba(255,255,255,0.02); }
html.dark .outline-file-link:hover { background: rgba(125,147,114,0.15); border-color: rgba(125,147,114,0.25); }
html.dark .composer-chapter { background: rgba(255,255,255,0.02); }
html.dark .composer-chapter:hover { background: rgba(255,255,255,0.04); border-color: rgba(255,255,255,0.06); }
html.dark .composer-row { border-color: rgba(255,255,255,0.04); }
html.dark .composer-link-btn { background: rgba(255,255,255,0.05); }
html.dark .composer-section-file { background: rgba(125,147,114,0.15); border-color: rgba(125,147,114,0.25); color: #9AB08F; }
html.dark .composer-unlink-btn:hover { background: rgba(255,255,255,0.1); }
html.dark .outline-inline-input { background: rgba(255,255,255,0.05); }
html.dark .outline-inline-input:focus { background: #1C1C1C; border-color: rgba(125, 147, 114, 0.4); box-shadow: 0 4px 12px rgba(0,0,0,0.5); }
html.dark .chapter-input { background: rgba(255,255,255,0.03); }
html.dark .onboarding-drag-capsule { background: rgba(125,147,114,0.1); border-color: rgba(125,147,114,0.3); color: #9AB08F; }
html.dark .onboarding-drag-capsule:hover,
html.dark .onboarding-drag-capsule.is-dragover { background: rgba(125,147,114,0.2); border-color: rgba(125,147,114,0.5); }

/* Custom Zen Dropdown (Unified for el-dropdown & el-select) */
.zen-dropdown,
.zen-dropdown.el-popper { border-radius: 14px !important; padding: 4px !important; background: rgba(255,255,255,0.85) !important; backdrop-filter: blur(12px) !important; -webkit-backdrop-filter: blur(12px) !important; border: 1px solid rgba(0,0,0,0.06) !important; box-shadow: 0 12px 32px rgba(0,0,0,0.12) !important; overflow: hidden !important; }
.zen-dropdown .el-popper__arrow { display: none !important; }
.zen-dropdown .el-select-dropdown { background: transparent !important; border: none !important; box-shadow: none !important; border-radius: 14px !important; }
.zen-dropdown .el-select-dropdown__list,
.zen-dropdown .el-dropdown-menu { padding: 2px !important; background: transparent !important; border: none !important; }
.zen-dropdown .el-dropdown-menu__item,
.zen-dropdown .el-select-dropdown__item { border-radius: 8px !important; margin: 2px !important; font-size: 13px !important; color: var(--text-primary) !important; transition: all 0.2s !important; padding: 8px 12px !important; line-height: 1.4 !important; height: auto !important; }
.zen-dropdown .el-dropdown-menu__item:hover,
.zen-dropdown .el-select-dropdown__item.is-hovering,
.zen-dropdown .el-select-dropdown__item:hover { background: rgba(139, 154, 110, 0.12) !important; color: var(--color-primary-accent, #8B9A6E) !important; }
.zen-dropdown .el-select-dropdown__item.selected,
.zen-dropdown .el-select-dropdown__item.is-selected { background: rgba(139, 154, 110, 0.18) !important; color: var(--color-primary-accent, #8B9A6E) !important; font-weight: 700 !important; }
.zen-dropdown .el-dropdown-menu__item.is-disabled,
.zen-dropdown .el-select-dropdown__item.is-disabled { opacity: 0.5 !important; background: transparent !important; color: var(--text-muted) !important; cursor: not-allowed !important; }
.zen-dropdown .el-dropdown-menu__item--divided { border-top: none !important; margin-top: 6px !important; position: relative; }
.zen-dropdown .el-dropdown-menu__item--divided::before { content: ''; position: absolute; top: -4px; left: 8px; right: 8px; height: 1px; background-color: rgba(0,0,0,0.06) !important; margin: 0 !important; }

html.dark .zen-dropdown,
html.dark .zen-dropdown.el-popper { background: rgba(30,30,30,0.85) !important; border-color: rgba(255,255,255,0.05) !important; box-shadow: 0 12px 32px rgba(0,0,0,0.4) !important; }
html.dark .zen-dropdown .el-dropdown-menu__item:hover,
html.dark .zen-dropdown .el-select-dropdown__item.is-hovering,
html.dark .zen-dropdown .el-select-dropdown__item:hover { background: rgba(139, 154, 110, 0.2) !important; color: #9AB08F !important; }
html.dark .zen-dropdown .el-select-dropdown__item.selected,
html.dark .zen-dropdown .el-select-dropdown__item.is-selected { background: rgba(139, 154, 110, 0.25) !important; color: #9AB08F !important; }
html.dark .zen-dropdown .el-dropdown-menu__item--divided::before { background-color: rgba(255,255,255,0.08) !important; }

/* ===== 关联文件气泡弹窗 (借鉴移动端卡片化胶囊设计) ===== */
.zen-popover { border-radius: 14px !important; padding: 16px !important; background: rgba(255,255,255,0.85) !important; backdrop-filter: blur(12px) !important; -webkit-backdrop-filter: blur(12px) !important; border: 1px solid rgba(0,0,0,0.05) !important; box-shadow: 0 12px 32px rgba(0,0,0,0.1) !important; }
html.dark .zen-popover { background: rgba(30,30,30,0.85) !important; border-color: rgba(255,255,255,0.05) !important; box-shadow: 0 12px 32px rgba(0,0,0,0.4) !important; }
.subject-capsule-grid { display: flex; flex-wrap: wrap; gap: 8px; }
.subject-capsule-item { display: inline-flex; align-items: center; gap: 6px; padding: 8px 16px; background: var(--color-bg-tertiary, #FAF7F2); border: 1.5px solid var(--border-default); border-radius: 9999px; font-size: 13px; font-weight: 600; color: var(--text-primary); cursor: pointer; transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1); }
.subject-capsule-item:hover { transform: translateY(-1px); background: var(--color-bg-tertiary); box-shadow: 0 2px 8px rgba(0, 0, 0, 0.05); border-color: rgba(139, 154, 110, 0.35); color: var(--color-primary-accent, #8B9A6E); }
.subject-capsule-item.is-active { background: rgba(139, 154, 110, 0.12) !important; border-color: #8B9A6E !important; color: #8B9A6E !important; box-shadow: 0 2px 8px rgba(139, 154, 110, 0.18); }
html.dark .subject-capsule-item.is-active { background: rgba(154, 176, 143, 0.15) !important; border-color: #9AB08F !important; color: #9AB08F !important; }
.subj-capsule-icon { font-size: 13px; }
@keyframes ai-spark-pulse { 0%, 100% { transform: scale(1); opacity: .5; } 50% { transform: scale(1.2); opacity: 1; } }
@keyframes ai-spark-float { 0%, 100% { transform: translateY(0); } 50% { transform: translateY(-6px); } }
@keyframes ai-dot-bounce { 0%, 80%, 100% { transform: scale(0); opacity: .3; } 40% { transform: scale(1); opacity: 1; } }
@keyframes ai-fade-in { from { opacity: 0; transform: translateY(10px); } to { opacity: 1; transform: translateY(0); } }
@keyframes ai-slide-up { from { opacity: 0; transform: translateY(8px) scale(0.98); } to { opacity: 1; transform: translateY(0) scale(1); } }

/* Drag and Drop Zone */
.drag-drop-zone { border: 2px dashed rgba(0,0,0,0.1); border-radius: 8px; padding: 24px; text-align: center; cursor: pointer; transition: all 0.2s; display: flex; flex-direction: column; align-items: center; justify-content: center; background: rgba(255,255,255,0.4); margin-bottom: 8px; }
.drag-drop-zone:hover { border-color: rgba(0,0,0,0.2); background: rgba(255,255,255,0.8); }
.drag-drop-zone.is-active { border-color: #8B9A6E; background: rgba(139, 154, 110, 0.08); }
.drag-text { font-size: 13px; color: var(--text-muted); font-weight: 500; }
.drag-hint { margin-top: 6px; color: var(--text-muted); font-size: 12px; }
html.dark .drag-drop-zone { border-color: rgba(255,255,255,0.1); background: rgba(0,0,0,0.2); }
html.dark .drag-drop-zone:hover { border-color: rgba(255,255,255,0.2); background: rgba(0,0,0,0.4); }
html.dark .drag-drop-zone.is-active { border-color: #9AB08F; background: rgba(154, 176, 143, 0.1); }

/* Home Modal Styles for Register Modal */
.modal-container { width: 90%; max-width: 520px; background: var(--color-bg-primary, #F7F2EB); border-radius: 20px; box-shadow: 0 20px 60px rgba(0, 0, 0, 0.12), 0 4px 16px rgba(0, 0, 0, 0.04); border: 0.5px solid var(--border-subtle); display: flex; flex-direction: column; overflow: hidden; animation: scale-up 0.3s cubic-bezier(0.16, 1, 0.3, 1); }
html.dark .modal-container { background: var(--color-bg-primary, #1f1e1c); border-color: rgba(163, 177, 155, 0.25); box-shadow: 0 20px 60px rgba(0, 0, 0, 0.4); }
@keyframes scale-up { from { transform: scale(0.95); opacity: 0; } to { transform: scale(1); opacity: 1; } }
.modal-container .modal-header { display: flex; justify-content: space-between; align-items: center; padding: 20px 24px; border-bottom: 0.5px solid var(--border-subtle); }
.modal-container .modal-header h3 { margin: 0; font-size: 16px; font-weight: 700; color: var(--text-primary); letter-spacing: -0.3px; }
.close-btn { background: none; border: none; font-size: 20px; color: var(--text-muted); cursor: pointer; padding: 4px 8px; border-radius: 4px; transition: all var(--transition-fast); }
.close-btn:hover { background: rgba(0, 0, 0, 0.04); color: var(--text-primary); }
html.dark .close-btn:hover { background: rgba(255, 255, 255, 0.06); }
.modal-container .modal-body { padding: 22px 28px; display: flex; flex-direction: column; gap: 20px; max-height: 70vh; overflow-y: auto; }
.form-group label { display: block; margin-bottom: 8px; font-size: 13px; font-weight: 600; color: var(--text-secondary); }
.styled-input, .styled-textarea { width: 100%; padding: 12px 14px; background: var(--color-bg-tertiary, #FAF7F2); border: 0.5px solid var(--border-default); border-radius: 12px; font-size: 13.5px; color: var(--text-primary); transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1); outline: none; box-sizing: border-box; font-family: inherit; }
.styled-input:focus, .styled-textarea:focus { border-color: #8B9A6E; background: var(--color-bg-tertiary, #FAF7F2); box-shadow: 0 0 0 3px rgba(139, 154, 110, 0.18); }
html.dark .styled-input:focus, html.dark .styled-textarea:focus { border-color: #9AB08F; background: rgba(255, 255, 255, 0.05); box-shadow: 0 0 0 3px rgba(139, 154, 110, 0.2); }
.styled-textarea { resize: vertical; line-height: 1.6; min-height: 100px; }
.styled-el-select { width: 100%; }
.styled-el-select :deep(.el-input__wrapper) { background: var(--color-bg-tertiary, #FAF7F2); border-radius: 12px; box-shadow: 0 0 0 1px var(--border-default) inset; padding: 4px 14px; transition: all 0.2s; }
.styled-el-select :deep(.el-input__wrapper.is-focus) { background: var(--color-bg-tertiary, #FAF7F2); box-shadow: 0 0 0 1px #8B9A6E inset, 0 0 0 3px rgba(139, 154, 110, 0.18) !important; }
html.dark .styled-el-select :deep(.el-input__wrapper.is-focus) { background: rgba(255, 255, 255, 0.05); box-shadow: 0 0 0 1px #9AB08F inset, 0 0 0 3px rgba(139, 154, 110, 0.2) !important; }
.modal-container .modal-footer { display: flex; justify-content: flex-end; gap: 12px; padding: 16px 28px 22px; border-top: 0.5px solid var(--border-subtle); background: transparent; }
.btn-secondary { background: var(--color-bg-tertiary, #FAF7F2); border: 0.5px solid var(--border-default); color: var(--text-secondary); padding: 8px 20px; border-radius: 9999px; font-size: 13px; font-weight: 600; cursor: pointer; transition: all 0.2s; }
.btn-secondary:hover { background: rgba(0, 0, 0, 0.05); color: var(--text-primary); }
.btn-primary { background: var(--btn-primary-bg, linear-gradient(135deg, #9EAD80 0%, #8B9A6E 100%)); border: none; color: #FFFFFF; padding: 8px 26px; border-radius: 9999px; font-size: 13px; font-weight: 700; cursor: pointer; transition: all 0.2s cubic-bezier(0.16, 1, 0.3, 1); box-shadow: 0 2px 8px rgba(139, 154, 110, 0.3); }
.btn-primary:hover:not(:disabled) { background: #76855B; transform: translateY(-1px); box-shadow: 0 4px 14px rgba(139, 154, 110, 0.45); }
.btn-primary:disabled { opacity: 0.45; cursor: not-allowed; box-shadow: none; }
html.dark .btn-primary { background: #9AB08F; color: #1a1a1a; }
html.dark .btn-primary:hover { background: #b0c2a7; box-shadow: 0 4px 12px rgba(154, 176, 143, 0.2); }

/* Center workspace view transition & preview wrapper */
.preview-pane-wrapper {
  flex: 1;
  display: flex;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
  position: relative;
}

.workspace-view-fade-enter-active,
.workspace-view-fade-leave-active {
  transition: opacity 0.2s cubic-bezier(0.16, 1, 0.3, 1), transform 0.2s cubic-bezier(0.16, 1, 0.3, 1);
  will-change: opacity, transform;
}

.workspace-view-fade-enter-from {
  opacity: 0;
  transform: translateY(6px);
}

.workspace-view-fade-leave-to {
  opacity: 0;
  transform: translateY(-4px);
}
.chat-msg-citations {
  margin-top: 12px;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  font-size: 12px;
}

.citation-collapse-pill {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 26px;
  padding: 0 10px;
  border-radius: 999px;
  border: 1px solid #eae6dd;
  background: #ffffff;
  color: var(--color-sage-dark, #5c6b44);
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  transition: border-color 0.16s ease, background-color 0.16s ease;
}

.citation-collapse-pill:hover {
  border-color: rgba(110, 127, 80, 0.45);
  background: #faf7f2;
}

.citation-chevron {
  color: var(--text-muted);
  transition: transform 0.2s ease;
}

.citation-chevron.is-expanded {
  transform: rotate(180deg);
}

.chat-msg-citations .citation-title-icon {
  color: var(--color-zen-sage, #8b9a6e);
  flex-shrink: 0;
}

.chat-msg-citations .citation-chips {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.chat-msg-citations .citation-chip {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  max-width: 100%;
  padding: 4px 9px;
  border-radius: 8px;
  border: 1px solid color-mix(in srgb, var(--color-zen-sage, #8b9a6e) 22%, var(--border-subtle, #e0deda));
  background: color-mix(in srgb, var(--color-bg-card, #ffffff) 85%, var(--color-bg-primary, #f5f1eb));
  color: var(--text-primary);
  font-size: 11.5px;
  line-height: 1.4;
  cursor: pointer;
  user-select: none;
  transition: all 0.16s ease;
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.02);
}

.chat-msg-citations .citation-chip:hover {
  background: color-mix(in srgb, var(--color-zen-sage, #8b9a6e) 12%, var(--color-bg-card, #ffffff));
  border-color: color-mix(in srgb, var(--color-zen-sage, #8b9a6e) 45%, var(--border-subtle, #e0deda));
  color: var(--color-sage-dark, #5c6b44);
  transform: translateY(-1px);
  box-shadow: 0 2px 6px color-mix(in srgb, var(--color-zen-sage, #8b9a6e) 10%, transparent);
}

.chat-msg-citations .citation-idx {
  font-family: var(--font-mono, monospace);
  font-weight: 700;
  font-size: 10.5px;
  color: var(--color-zen-sage, #8b9a6e);
  flex-shrink: 0;
}

.chat-msg-citations .citation-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 220px;
  color: var(--text-secondary);
}

.chat-msg-citations .citation-chip:hover .citation-name {
  color: var(--color-sage-dark, #5c6b44);
}

.chat-msg-footer {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  margin-top: 10px;
  animation: chat-footer-fade-in 0.22s ease both;
}

@keyframes chat-footer-fade-in {
  0% { opacity: 0; transform: translateY(3px); }
  100% { opacity: 1; transform: translateY(0); }
}

.chat-footer-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 26px;
  padding: 0 9px;
  border-radius: 7px;
  border: 1px solid #eae6dd;
  background: transparent;
  color: var(--text-muted);
  font-size: 11.5px;
  font-weight: 500;
  cursor: pointer;
  transition: color 0.16s ease, border-color 0.16s ease, background-color 0.16s ease;
}

.chat-footer-btn:hover {
  color: var(--color-sage-dark, #5c6b44);
  border-color: rgba(110, 127, 80, 0.35);
  background: rgba(139, 154, 110, 0.08);
}

.ai-model-switch.is-locked {
  opacity: 0.62;
  cursor: not-allowed;
}

.ai-header-actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.ai-history-toggle.is-active {
  background: rgba(139, 154, 110, 0.16);
  border-color: rgba(139, 154, 110, 0.45);
  color: var(--color-primary-accent, #8B9A6E);
}

.ai-history-drawer {
  position: absolute;
  top: 56px;
  left: 16px;
  right: 16px;
  z-index: 12;
  max-height: 360px;
  display: flex;
  flex-direction: column;
  padding: 10px;
  border-radius: 14px;
  background: var(--surface-card);
  border: 1px solid var(--card-border-subtle);
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.08), 0 3px 10px rgba(0, 0, 0, 0.04);
}

.ai-history-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 2px 6px 8px;
  border-bottom: 0.5px solid var(--border-subtle);
}

.ai-history-title {
  font-size: 12px;
  font-weight: 700;
  color: var(--text-secondary);
}

.ai-history-close {
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
}

.ai-history-close:hover {
  background: rgba(0, 0, 0, 0.05);
  color: var(--text-primary);
}

.ai-history-empty {
  padding: 24px 12px;
  text-align: center;
  font-size: 12.5px;
  color: var(--text-muted);
}

.ai-history-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
  margin-top: 8px;
  overflow-y: auto;
}

.ai-history-item {
  display: flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border-radius: 10px;
  border: 1px solid transparent;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}

.ai-history-item:hover {
  background: rgba(0, 0, 0, 0.035);
}

.ai-history-item.is-active {
  background: var(--color-primary-light, rgba(139, 154, 110, 0.12));
  border-color: rgba(139, 154, 110, 0.3);
}

.ai-history-item.is-disabled {
  opacity: 0.65;
}

.ai-history-select-btn {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  border: none;
  background: transparent;
  padding: 0;
  text-align: left;
  cursor: pointer;
}

.ai-history-select-btn:disabled {
  cursor: not-allowed;
}

.ai-history-item-title {
  width: 100%;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--text-primary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ai-history-item-meta {
  font-size: 11px;
  color: var(--text-muted);
}

.ai-history-item-actions {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  flex-shrink: 0;
}

.ai-history-action-btn {
  width: 24px;
  height: 24px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.ai-history-action-btn:hover:not(:disabled) {
  background: rgba(0, 0, 0, 0.06);
  color: var(--text-primary);
}

.ai-history-action-btn.danger:hover:not(:disabled) {
  background: color-mix(in srgb, var(--color-danger, #c0392b) 12%, transparent);
  color: var(--color-danger, #c0392b);
}

.ai-history-action-btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.ai-history-rename-input {
  flex: 1;
  min-width: 0;
  height: 26px;
  padding: 0 8px;
  border-radius: 6px;
  border: 1px solid var(--color-primary-accent, #8B9A6E);
  background: var(--color-bg-card, #ffffff);
  color: var(--text-primary);
  font-size: 12.5px;
  outline: none;
}

.ai-scope-switch-banner {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin: 0 18px 8px;
  padding: 8px 12px;
  border-radius: 10px;
  background: color-mix(in srgb, var(--color-zen-sage, #8B9A6E) 9%, var(--color-bg-card, #ffffff));
  border: 1px solid color-mix(in srgb, var(--color-zen-sage, #8B9A6E) 25%, transparent);
}

.ai-scope-switch-text {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.ai-scope-switch-hint {
  font-size: 12px;
  color: var(--text-secondary);
}

.ai-scope-switch-cta {
  padding: 3px 9px;
  border-radius: 6px;
  border: 1px solid color-mix(in srgb, var(--color-zen-sage, #8B9A6E) 35%, transparent);
  background: var(--color-bg-card, #ffffff);
  color: var(--color-sage-dark, #5c6b44);
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.15s ease;
}

.ai-scope-switch-cta:hover {
  background: var(--color-zen-sage, #8B9A6E);
  color: #ffffff;
}

.ai-scope-switch-close {
  width: 22px;
  height: 22px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-muted);
  cursor: pointer;
  flex-shrink: 0;
}

html.dark .ai-history-drawer {
  background: #292825;
  border-color: rgba(255, 255, 255, 0.09);
  box-shadow: 0 14px 36px rgba(0, 0, 0, 0.42);
}

html.dark .ai-history-item:hover {
  background: rgba(255, 255, 255, 0.05);
}

html.dark .ai-history-rename-input,
html.dark .ai-scope-switch-cta {
  background: rgba(255, 255, 255, 0.06);
  color: var(--text-primary);
}

html.dark .ai-scope-switch-banner {
  background: rgba(139, 154, 110, 0.14);
  border-color: rgba(139, 154, 110, 0.28);
}

html.dark .citation-collapse-pill {
  background: rgba(255, 255, 255, 0.05);
  border-color: rgba(255, 255, 255, 0.12);
  color: #a3b899;
}

html.dark .chat-footer-btn {
  border-color: rgba(255, 255, 255, 0.1);
}

.chat-msg-interrupted-bar {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 12px;
  padding: 8px 12px;
  border-radius: 9px;
  background: color-mix(in srgb, var(--color-warning, #d9822b) 8%, var(--color-bg-card, #ffffff));
  border: 1px solid color-mix(in srgb, var(--color-warning, #d9822b) 22%, transparent);
}

.interrupted-hint {
  font-size: 12px;
  color: var(--text-muted);
}

.chat-retry-reply-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  border: 1px solid color-mix(in srgb, var(--color-zen-sage, #8b9a6e) 30%, transparent);
  border-radius: 6px;
  background: color-mix(in srgb, var(--color-zen-sage, #8b9a6e) 12%, var(--color-bg-card, #ffffff));
  color: var(--color-sage-dark, #5c6b44);
  font-size: 11.5px;
  font-weight: 600;
  cursor: pointer;
  transition: all 0.16s ease;
}

.chat-retry-reply-btn:hover {
  background: var(--color-zen-sage, #8b9a6e);
  color: #ffffff;
}

.block-review-badge {
  display: inline-flex;
  align-items: center;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 600;
  background: rgba(139, 154, 110, 0.12);
  color: var(--color-sage-dark, #5c6b44);
}

.block-review-badge.is-learning {
  background: rgba(179, 192, 207, 0.24);
  color: var(--text-secondary);
}

.block-review-badge.is-due {
  background: color-mix(in srgb, var(--color-warning, #d9822b) 15%, transparent);
  color: #b45d14;
}

.block-review-badge.is-mastered {
  background: rgba(139, 154, 110, 0.18);
  color: var(--color-sage-dark, #4f6038);
}

html.dark .block-review-badge {
  color: #b8cca9;
}

/* ===== Responsive Flex Optimization for Smaller Screens & 125%/150% DPI ===== */
@media (max-width: 1280px) {
  .workspace-center {
    min-width: 340px;
  }
  .tier2-drawer.is-open {
    max-width: 280px;
  }
  .workspace-right.is-open {
    min-width: 280px;
    max-width: 480px;
  }
}

@media (max-width: 1080px) {
  .workspace-center {
    min-width: 320px;
  }
  .tier2-drawer.is-open {
    max-width: 240px;
  }
}

@media (max-width: 960px) {
  .workspace-center {
    min-width: 280px;
  }
  .tier2-drawer.is-open {
    max-width: 200px;
  }
  .workspace-right.is-open {
    min-width: 260px;
    max-width: 360px;
  }
}
</style>
