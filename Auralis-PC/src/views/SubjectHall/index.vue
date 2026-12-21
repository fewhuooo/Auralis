<template>
  <div class="hall-container">
    <!-- 空学科全屏引导 -->
    <div v-if="subjectStore.subjects.length === 0" class="hall-global-empty">
      <div class="hall-global-empty-icon" aria-hidden="true">
        <IconBooks :size="32" :stroke-width="1.6" />
      </div>
      <h1 class="hall-global-empty-title">
        {{ t({ 'zh-CN': '还没有学科空间', en: 'No subjects yet', ja: '科目がまだありません' }) }}
      </h1>
      <p class="hall-global-empty-desc">
        {{ t({ 'zh-CN': '创建你的第一个学科空间，开始系统化沉淀资料、笔记与复习计划', en: 'Create your first subject to organize materials, notes, and review plans', ja: '最初の科目を作成して資料・ノート・復習計画を整理しましょう' }) }}
      </p>
      <button type="button" class="hall-primary-solid-btn" data-subject-popover-trigger @click="openCreateSubject(null, $event, 'center')">
        <IconPlus :size="15" :stroke-width="2.1" />
        <span>{{ t({ 'zh-CN': '创建第一个学科', en: 'Create first subject', ja: '最初の科目を作成' }) }}</span>
      </button>
    </div>

    <!-- 主从两栏：左选学科列表 + 右看单科统计 -->
    <div v-else class="hall-split">
      <!-- 左栏：学科选择器 -->
      <aside class="hall-list-column" :aria-label="t({ 'zh-CN': '学科列表', en: 'Subject list', ja: '科目一覧' })">
        <header class="hall-list-header">
          <div class="hall-title-wrap">
            <h1 class="hall-title">{{ t({ 'zh-CN': '学科', en: 'Subjects', ja: '科目' }) }}</h1>
            <span class="hall-total-count">{{ subjectStore.subjects.length }}</span>
          </div>
          <button
            type="button"
            class="hall-create-btn"
            data-subject-popover-trigger
            :aria-label="t({ 'zh-CN': '新建学科空间', en: 'New subject', ja: '科目を作成' })"
            @click="openCreateSubject(null, $event, 'right')"
          >
            <IconPlus :size="14" :stroke-width="2.2" />
            <span>{{ t({ 'zh-CN': '新建', en: 'New', ja: '新規' }) }}</span>
          </button>
        </header>

        <!-- 搜索框 -->
        <div class="hall-search-box">
          <IconSearch :size="14" :stroke-width="2" class="search-icon" aria-hidden="true" />
          <input
            v-model="searchQuery"
            type="text"
            class="search-input"
            :placeholder="t({ 'zh-CN': '搜索学科…', en: 'Search subjects…', ja: '科目を検索…' })"
          />
          <button
            v-if="searchQuery"
            type="button"
            class="search-clear-btn"
            :aria-label="t({ 'zh-CN': '清空搜索', en: 'Clear search', ja: '検索をクリア' })"
            @click="searchQuery = ''"
          >
            <IconX :size="13" :stroke-width="2.2" />
          </button>
        </div>

        <!-- 筛选与排序工具条 -->
        <div class="hall-toolbar">
          <div class="hall-filter-tabs" role="group" :aria-label="t({ 'zh-CN': '学科筛选', en: 'Filter subjects', ja: '科目フィルター' })">
            <button
              type="button"
              class="hall-filter-btn"
              :class="{ 'is-active': activeFilter === 'all' }"
              :aria-pressed="activeFilter === 'all'"
              @click="activeFilter = 'all'"
            >
              {{ t({ 'zh-CN': '全部', en: 'All', ja: 'すべて' }) }}
            </button>
            <button
              type="button"
              class="hall-filter-btn"
              :class="{ 'is-active': activeFilter === 'due' }"
              :aria-pressed="activeFilter === 'due'"
              @click="activeFilter = 'due'"
            >
              <span>{{ t({ 'zh-CN': '待复习', en: 'Due', ja: '復習待ち' }) }}</span>
              <span v-if="dueSubjectsCount > 0" class="filter-count">{{ dueSubjectsCount }}</span>
            </button>
          </div>

          <div ref="sortDropdownRef" class="sort-dropdown-wrap" @click.stop>
            <button
              type="button"
              class="sort-trigger-btn"
              aria-haspopup="listbox"
              :aria-expanded="isSortMenuOpen"
              @click="isSortMenuOpen = !isSortMenuOpen"
            >
              <span>{{ currentSortLabel }}</span>
              <IconChevronDown :size="13" :stroke-width="2" class="sort-chevron" :class="{ 'is-open': isSortMenuOpen }" />
            </button>
            <div v-if="isSortMenuOpen" class="sort-menu" role="listbox">
              <button
                v-for="option in sortOptions"
                :key="option.value"
                type="button"
                role="option"
                class="sort-menu-item"
                :class="{ 'is-selected': activeSort === option.value }"
                :aria-selected="activeSort === option.value"
                @click="selectSort(option.value)"
              >
                {{ option.label }}
              </button>
            </div>
          </div>
        </div>

        <!-- 紧凑学科列表 -->
        <div v-if="filteredSubjects.length > 0" ref="subjectListRef" class="subject-list">
          <div
            v-for="subj in filteredSubjects"
            :key="subj.id"
            class="subject-card"
            :class="{ 'is-selected': selectedSubjectId === subj.id }"
            role="button"
            tabindex="0"
            :aria-label="t({ 'zh-CN': '选择学科 {name}，双击进入工作区', en: 'Select subject {name}', ja: '科目「{name}」を選択' }, { name: subj.name })"
            :aria-current="selectedSubjectId === subj.id ? 'true' : undefined"
            @click="selectSubject(subj.id)"
            @dblclick="openSubjectWorkspace(subj.id)"
            @keydown.enter="openSubjectWorkspace(subj.id)"
          >
            <div class="subject-row-top">
              <div class="subject-name-wrap">
                <span class="subject-icon" aria-hidden="true">
                  <ElIcon :size="16">
                    <component :is="getSubjectIconComponent(subj.icon)" />
                  </ElIcon>
                </span>
                <span class="subject-name">{{ subj.name }}</span>
              </div>

              <div class="subject-row-right">
                <span
                  v-if="getSubjectProportions(subj).concluded"
                  class="concluded-badge"
                >
                  {{ t({ 'zh-CN': '已结课', en: 'Concluded', ja: '修了済み' }) }}
                </span>
                <button
                  v-else-if="getSubjectProportions(subj).dueCount > 0"
                  type="button"
                  class="due-badge"
                  :aria-label="t({ 'zh-CN': '立即复习 {name}，当前有 {count} 条到期', en: 'Review {count} due items in {name}', ja: '{name}の期限切れ{count}件を復習' }, { name: subj.name, count: getSubjectProportions(subj).dueCount })"
                  @click.stop="openSubjectReview(subj.id)"
                  @dblclick.stop
                  @keydown.enter.stop
                >
                  {{ t({ 'zh-CN': '{count} 到期', en: '{count} due', ja: '{count} 期限' }, { count: getSubjectProportions(subj).dueCount }) }}
                </button>
                <button
                  type="button"
                  class="card-enter-btn"
                  :aria-label="t({ 'zh-CN': '进入 {name} 工作区', en: 'Open {name} workspace', ja: '{name} ワークスペースを開く' }, { name: subj.name })"
                  @click.stop="openSubjectWorkspace(subj.id)"
                  @dblclick.stop
                  @keydown.enter.stop
                  @mouseenter="showZenTooltip($event, `enter-${subj.id}`, t({ 'zh-CN': '进入工作区', en: 'Open workspace', ja: 'ワークスペースを開く' }))"
                  @mouseleave="hideZenTooltip"
                  @focus="showZenTooltip($event, `enter-${subj.id}`, t({ 'zh-CN': '进入工作区', en: 'Open workspace', ja: 'ワークスペースを開く' }))"
                  @blur="hideZenTooltip"
                >
                  <IconArrowRight :size="14" :stroke-width="2" />
                </button>
              </div>
            </div>

            <div class="subject-row-meta">
              <span class="subject-counts">
                {{ t({ 'zh-CN': '{files} 资料 · {blocks} 知识块', en: '{files} files · {blocks} blocks', ja: '資料{files} · 知識{blocks}' }, { files: subj.fileCount || 0, blocks: subj.blockCount || 0 }) }}
              </span>
              <span v-if="getSubjectProportions(subj).total > 0" class="subject-mastery-pct">{{ getMasteryPercent(subj) }}%</span>
            </div>

            <div class="subject-row-bar" aria-hidden="true">
              <div
                class="subject-bar-seg subject-bar-seg--mastered"
                :style="{ width: `${getSubjectProportions(subj).masteredPct}%` }"
              ></div>
              <div
                class="subject-bar-seg subject-bar-seg--due"
                :style="{ width: `${getSubjectProportions(subj).reviewingPct}%` }"
              ></div>
            </div>
          </div>

          <div
            v-if="activeIndicatorStyle"
            class="subject-active-indicator"
            :class="{ 'is-animated': activeIndicatorReady }"
            :style="activeIndicatorStyle"
            aria-hidden="true"
          ></div>
        </div>

        <!-- 搜索 / 筛选空状态 -->
        <div v-else class="hall-filter-empty">
          <p class="hall-filter-empty-title">
            {{ activeFilter === 'due' && !searchQuery.trim()
              ? t({ 'zh-CN': '暂无待复习学科', en: 'No due subjects', ja: '復習待ちの科目はありません' })
              : t({ 'zh-CN': '未找到匹配学科', en: 'No matching subjects', ja: '該当する科目がありません' }) }}
          </p>
          <p class="hall-filter-empty-desc">
            {{ activeFilter === 'due' && !searchQuery.trim()
              ? t({ 'zh-CN': '当前没有到期的复习卡片', en: 'No review cards due now', ja: '期限切れのカードはありません' })
              : t({ 'zh-CN': '试试其他关键词或清空筛选', en: 'Try another keyword or reset', ja: '別のキーワードを試すか条件をクリア' }) }}
          </p>
          <button type="button" class="hall-reset-filter-btn" @click="resetFilters">
            {{ t({ 'zh-CN': '清空筛选', en: 'Reset filters', ja: '条件をクリア' }) }}
          </button>
        </div>
      </aside>

      <!-- 右栏：单科统计大盘与学科管理 -->
      <main ref="detailColumnRef" class="hall-detail-column">
        <template v-if="selectedSubject">
          <!-- 无框编辑式学科顶栏 -->
          <header class="detail-header">
            <div class="detail-header-left">
              <Transition :name="subjectSwitchDirection === 'backward' ? 'detail-swap-backward' : 'detail-swap-forward'">
                <div :key="selectedSubject.id" class="detail-header-copy">
                  <div class="detail-title-row">
                    <span class="detail-subject-icon" aria-hidden="true">
                      <ElIcon :size="20">
                        <component :is="getSubjectIconComponent(selectedSubject.icon)" />
                      </ElIcon>
                    </span>
                    <h2 class="detail-title">{{ selectedSubject.name }}</h2>
                    <span v-if="getSubjectProportions(selectedSubject).concluded" class="concluded-badge is-detail">
                      {{ t({ 'zh-CN': '已结课', en: 'Concluded', ja: '修了済み' }) }}
                    </span>
                    <span v-else-if="getSubjectProportions(selectedSubject).courseEndDate" class="course-end-pill">
                      {{ t({ 'zh-CN': '结课 {date}', en: 'Ends {date}', ja: '終了 {date}' }, { date: getSubjectProportions(selectedSubject).courseEndDate ?? '' }) }}
                    </span>
                  </div>
                  <p v-if="selectedSubject.description?.trim()" class="detail-desc">
                    {{ selectedSubject.description.trim() }}
                  </p>
                </div>
              </Transition>
            </div>

            <div class="detail-actions">
              <button
                type="button"
                class="detail-icon-btn"
                data-subject-popover-trigger
                :aria-label="t({ 'zh-CN': '编辑学科', en: 'Edit subject', ja: '科目を編集' })"
                @click="openCreateSubject(selectedSubject, $event, 'below-end')"
                @mouseenter="showZenTooltip($event, 'detail-edit', t({ 'zh-CN': '编辑学科信息', en: 'Edit subject', ja: '科目を編集' }))"
                @mouseleave="hideZenTooltip"
                @focus="showZenTooltip($event, 'detail-edit', t({ 'zh-CN': '编辑学科信息', en: 'Edit subject', ja: '科目を編集' }))"
                @blur="hideZenTooltip"
              >
                <IconPencil :size="15" :stroke-width="1.9" />
              </button>
              <button
                type="button"
                class="detail-icon-btn"
                :class="{ 'is-concluded': getSubjectProportions(selectedSubject).concluded }"
                :disabled="isUpdatingReviewSetting"
                :aria-label="getSubjectProportions(selectedSubject).concluded
                  ? t({ 'zh-CN': '恢复学习 · 重新开启复习提醒', en: 'Resume study · re-enable reminders', ja: '学習を再開・通知をオン' })
                  : t({ 'zh-CN': '标记结课 · 暂停首页复习提醒', en: 'Conclude course · pause reminders', ja: '修了済みにする・通知を停止' })"
                @click="toggleSubjectConcluded(selectedSubject.id)"
                @mouseenter="showZenTooltip($event, 'detail-conclude', getSubjectProportions(selectedSubject).concluded
                  ? t({ 'zh-CN': '恢复学习 · 重新开启复习提醒', en: 'Resume study · re-enable reminders', ja: '学習を再開・通知をオン' })
                  : t({ 'zh-CN': '标记结课 · 暂停首页复习提醒', en: 'Conclude course · pause reminders', ja: '修了済みにする・通知を停止' }))"
                @mouseleave="hideZenTooltip"
                @focus="showZenTooltip($event, 'detail-conclude', getSubjectProportions(selectedSubject).concluded
                  ? t({ 'zh-CN': '恢复学习 · 重新开启复习提醒', en: 'Resume study · re-enable reminders', ja: '学習を再開・通知をオン' })
                  : t({ 'zh-CN': '标记结课 · 暂停首页复习提醒', en: 'Conclude course · pause reminders', ja: '修了済みにする・通知を停止' }))"
                @blur="hideZenTooltip"
              >
                <IconRotate v-if="getSubjectProportions(selectedSubject).concluded" :size="15" :stroke-width="1.9" />
                <IconCircleCheck v-else :size="15" :stroke-width="1.9" />
              </button>
              <button
                type="button"
                class="detail-icon-btn is-danger"
                :aria-label="t({ 'zh-CN': '删除学科', en: 'Delete subject', ja: '科目を削除' })"
                @click="confirmDeleteSubject(selectedSubject)"
                @mouseenter="showZenTooltip($event, 'detail-delete', t({ 'zh-CN': '删除学科', en: 'Delete subject', ja: '科目を削除' }))"
                @mouseleave="hideZenTooltip"
                @focus="showZenTooltip($event, 'detail-delete', t({ 'zh-CN': '删除学科', en: 'Delete subject', ja: '科目を削除' }))"
                @blur="hideZenTooltip"
              >
                <IconTrash :size="15" :stroke-width="1.9" />
              </button>
              <button
                type="button"
                class="detail-enter-btn"
                @click="openSubjectWorkspace(selectedSubject.id)"
              >
                <span>{{ t({ 'zh-CN': '进入工作区', en: 'Open workspace', ja: 'ワークスペースへ' }) }}</span>
                <IconArrowRight :size="15" :stroke-width="2" />
              </button>
            </div>
          </header>

          <!-- 零资料 / 零知识块新学科轻引导卡 -->
          <div
            v-if="isSelectedSubjectEmpty"
            :key="selectedSubject.id"
            class="empty-subject-card"
          >
            <div class="empty-subject-icon" aria-hidden="true">
              <IconBooks :size="26" :stroke-width="1.6" />
            </div>
            <h3 class="empty-subject-title">
              {{ t({ 'zh-CN': '「{name}」暂无学习资料', en: '“{name}” has no materials yet', ja: '「{name}」にはまだ資料がありません' }, { name: selectedSubject.name }) }}
            </h3>
            <p class="empty-subject-desc">
              {{ t({ 'zh-CN': '导入第一份资料，或直接进入工作区整理。', en: 'Import your first material or open the workspace.', ja: '最初の資料を取り込むか、ワークスペースを開いて整理しましょう。' }) }}
            </p>
            <div class="empty-subject-actions">
              <button type="button" class="hall-primary-solid-btn" @click="openFirstImportDialog">
                <IconUpload :size="15" :stroke-width="2" />
                <span>{{ t({ 'zh-CN': '导入第一份资料', en: 'Import first material', ja: '最初の資料を取り込む' }) }}</span>
              </button>
              <button type="button" class="hall-secondary-btn" @click="openSubjectWorkspace(selectedSubject.id)">
                <span>{{ t({ 'zh-CN': '进入工作区', en: 'Open workspace', ja: 'ワークスペースへ' }) }}</span>
                <IconArrowRight :size="14" :stroke-width="2" />
              </button>
            </div>
          </div>

          <!-- 单科统计大盘（复用并嵌入） -->
          <SubjectStatsPane
            v-else
            ref="statsPaneRef"
            :subject-id="selectedSubject.id"
            embedded
            @request-import="openFirstImportDialog"
          />
        </template>

        <div v-else-if="subjectStore.subjects.length > 0" class="empty-subject-card">
          <div class="empty-subject-icon" aria-hidden="true">
            <IconSearch :size="24" :stroke-width="1.7" />
          </div>
          <h3 class="empty-subject-title">
            {{ activeFilter === 'due' && !searchQuery.trim()
              ? t({ 'zh-CN': '暂无待复习学科', en: 'No due subjects', ja: '復習待ちの科目はありません' })
              : t({ 'zh-CN': '未找到匹配学科', en: 'No matching subjects', ja: '該当する科目がありません' }) }}
          </h3>
          <p class="empty-subject-desc">
            {{ activeFilter === 'due' && !searchQuery.trim()
              ? t({ 'zh-CN': '当前没有到期的复习卡片，可清空筛选查看全部学科。', en: 'No review cards are due now. Reset filters to view all subjects.', ja: '期限切れの復習カードはありません。条件をクリアして全科目を表示できます。' })
              : t({ 'zh-CN': '当前筛选条件下没有可展示的学科，试试其他关键词或清空筛选。', en: 'No subjects match the current filter. Try another keyword or reset filters.', ja: '現在の条件に一致する科目がありません。別のキーワードを試すか条件をクリアしてください。' }) }}
          </p>
          <div class="empty-subject-actions">
            <button type="button" class="hall-reset-filter-btn" @click="resetFilters">
              {{ t({ 'zh-CN': '清空筛选', en: 'Reset filters', ja: '条件をクリア' }) }}
            </button>
          </div>
        </div>
      </main>
    </div>

    <!-- 新建 / 编辑学科弹窗 -->
    <SubjectCreateModal
      v-model="showSubjectModal"
      :anchor="subjectPopoverAnchor"
      :saving="isSavingSubject"
      :subject-data="selectedSubjectForEditPayload"
      @close="closeCreateSubject"
      @save="handleSaveSubject"
    />

    <!-- 高危操作确认：删除学科（明示连带删除数量） -->
    <ModalShell
      v-model="showDeleteModal"
      size="sm"
      :prevent-close="isDeletingSubject"
      :title="t({ 'zh-CN': '删除学科空间', en: 'Delete subject', ja: '科目を削除' })"
      :aria-label="t({ 'zh-CN': '删除学科空间确认', en: 'Confirm delete subject', ja: '科目の削除確認' })"
      @update:model-value="(val) => { if (!val) closeDeleteModal() }"
      @close="closeDeleteModal"
    >
      <div v-if="subjectPendingDelete" class="delete-confirm-body">
        <div class="delete-confirm-lead">
          <div class="modal-hero-badge hero-danger" aria-hidden="true">
            <IconTrash :size="20" :stroke-width="1.8" />
          </div>
          <div class="delete-confirm-copy">
            <p class="delete-confirm-heading">
              {{ t({ 'zh-CN': '确定要删除「{name}」吗？', en: 'Delete “{name}”?', ja: '「{name}」を削除しますか？' }, { name: subjectPendingDelete.name }) }}
            </p>
            <p class="delete-confirm-warn">
              {{ t({ 'zh-CN': '此操作将一并移除该学科下的以下本地与关联数据，且无法撤销：', en: 'This permanently removes the linked data below and cannot be undone:', ja: 'この科目に紐づく以下のデータも削除され、元に戻せません：' }) }}
            </p>
          </div>
        </div>

        <div class="modal-card-inset delete-impact-summary">
          <div class="delete-impact-item">
            <span class="delete-impact-label">{{ t({ 'zh-CN': '学习资料', en: 'Materials', ja: '資料' }) }}</span>
            <strong class="delete-impact-value">
              {{ isLoadingDeleteImpact ? '…' : deleteImpactLoadError ? '—' : t({ 'zh-CN': '{count} 份', en: '{count}', ja: '{count}件' }, { count: deleteImpactCounts.fileCount }) }}
            </strong>
          </div>
          <div class="delete-impact-item">
            <span class="delete-impact-label">{{ t({ 'zh-CN': '知识块', en: 'Blocks', ja: '知識ブロック' }) }}</span>
            <strong class="delete-impact-value">
              {{ isLoadingDeleteImpact ? '…' : deleteImpactLoadError ? '—' : t({ 'zh-CN': '{count} 个', en: '{count}', ja: '{count}件' }, { count: deleteImpactCounts.blockCount }) }}
            </strong>
          </div>
          <div class="delete-impact-item">
            <span class="delete-impact-label">{{ t({ 'zh-CN': '关联任务', en: 'Tasks', ja: 'タスク' }) }}</span>
            <strong class="delete-impact-value">
              {{ isLoadingDeleteImpact ? '…' : deleteImpactLoadError ? '—' : t({ 'zh-CN': '{count} 项', en: '{count}', ja: '{count}件' }, { count: deleteImpactCounts.taskCount }) }}
            </strong>
          </div>
          <div class="delete-impact-item">
            <span class="delete-impact-label">{{ t({ 'zh-CN': '学习笔记', en: 'Notes', ja: 'ノート' }) }}</span>
            <strong class="delete-impact-value">
              {{ isLoadingDeleteImpact ? '…' : deleteImpactLoadError ? '—' : t({ 'zh-CN': '{count} 篇', en: '{count}', ja: '{count}件' }, { count: deleteImpactCounts.noteCount }) }}
            </strong>
          </div>
        </div>
        <p v-if="deleteImpactLoadError" class="delete-confirm-warn">
          {{ t({ 'zh-CN': '关联统计加载失败，删除仍会一并移除该学科关联数据。', en: 'Failed to load linked counts; deleting still removes all linked data.', ja: '関連件数の取得に失敗しましたが、削除時は関連データも一括削除されます。' }) }}
        </p>
      </div>

      <template #footer>
        <button
          type="button"
          class="modal-btn modal-btn-secondary"
          :disabled="isDeletingSubject"
          @click="closeDeleteModal"
        >
          {{ t({ 'zh-CN': '取消', en: 'Cancel', ja: 'キャンセル' }) }}
        </button>
        <button
          type="button"
          class="modal-btn modal-btn-danger"
          :disabled="isDeletingSubject || isLoadingDeleteImpact"
          @click="executeDeleteSubject"
        >
          {{ isDeletingSubject ? t({ 'zh-CN': '正在删除…', en: 'Deleting…', ja: '削除中…' }) : t({ 'zh-CN': '确认删除', en: 'Delete permanently', ja: '完全に削除' }) }}
        </button>
      </template>
    </ModalShell>

    <!-- 导入第一份资料弹窗（默认绑定当前选中学科） -->
    <FileRegisterDialog
      v-model="showFileImportModal"
      :title="t({ 'zh-CN': '导入学习资料', en: 'Import study material', ja: '学習資料を取り込む' })"
      :default-subject-id="selectedSubject?.id || ''"
      :is-uploading="isImportingFile"
      :upload-progress="importProgress"
      :upload-stage="importStage"
      @submit="handleImportFileSubmit"
      @cancel="handleImportFileCancel"
    />

    <!-- 自定义浅色悬浮提示 -->
    <div
      v-if="zenTooltip"
      role="tooltip"
      class="zen-light-tooltip"
      :class="`is-${zenTooltip.placement}`"
      :style="zenTooltipStyle"
    >
      {{ zenTooltip.text }}
    </div>
  </div>
</template>

<script setup lang="ts">
import { t } from '@/i18n'
import { ref, computed, nextTick, onMounted, onUnmounted, watch } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { ElIcon, ElNotification } from 'element-plus'
import {
  IconPencil,
  IconTrash,
  IconPlus,
  IconBooks,
  IconSearch,
  IconX,
  IconArrowRight,
  IconChevronDown,
  IconCircleCheck,
  IconRotate,
  IconUpload,
} from '@tabler/icons-vue'
import 'element-plus/theme-chalk/el-notification.css'

import { useSubjectStore, type Subject } from '@/store/useSubjectStore'
import { useStatsStore } from '@/store/useStatsStore'
import { useAuthStore } from '@/store/useAuthStore'
import { useSyncStore } from '@/store/useSyncStore'
import { useSourceStore } from '@/store/useSourceStore'
import { useAssetStore } from '@/store/useAssetStore'
import { useReviewStore } from '@/store/useReviewStore'
import { subscribeProjectionChange } from '@/services/localProjectionEvents'
import {
  RECENT_LEARNING_EVENT,
  readRecentLearningEntries,
  recordRecentFileVisit,
  type RecentLearningEntry,
} from '@/services/recentLearningTracker'
import { validateUploadFile } from '@/utils/filePreview'
import { useZenTooltip } from '@/composables/useZenTooltip'
import {
  isValidRegistrationTitle,
  sanitizeRegistrationTitle,
  uploadAndRegisterFileSource,
} from '@/composables/useFileRegistration'
import { formatLocalDate, isSubjectConcluded, SyncScopeChangedError, type ReviewSubjectSetting } from '@/services/localCore'
import { computeMasteryDistribution } from '@/utils/statsMetrics'
import SubjectCreateModal, { type SubjectPopoverAnchor } from '@/components/subject/SubjectCreateModal.vue'
import SubjectStatsPane from '@/components/subject/SubjectStatsPane.vue'
import FileRegisterDialog from '@/components/asset/FileRegisterDialog.vue'
import ModalShell from '@/components/modal/ModalShell.vue'
import { hasOpenModals, hasVisibleExternalOverlay } from '@/components/modal/modalManager'
import { getSubjectIconComponent } from '@/utils/subjectIcon'

export interface SubjectMasteryStats {
  masteredPercent: number
  pendingPct: number
  reviewingPct: number
  masteredPct: number
  pendingCount: number
  reviewingCount: number
  masteredCount: number
  dueCount: number
  total: number
  concluded: boolean
  courseEndDate: string | null
}

interface SubjectFormSubmission {
  id?: string
  name: string
  description: string
  icon: string
  version?: number
  courseEndDate?: string | null
}

interface SubjectDeleteImpactCounts {
  fileCount: number
  blockCount: number
  taskCount: number
  noteCount: number
}

type SubjectFilterMode = 'all' | 'due'
type SubjectSortMode = 'default' | 'due' | 'recent' | 'mastery'

const defaultMasteryStats: SubjectMasteryStats = {
  masteredPercent: 0,
  pendingPct: 0,
  reviewingPct: 0,
  masteredPct: 0,
  pendingCount: 0,
  reviewingCount: 0,
  masteredCount: 0,
  dueCount: 0,
  total: 0,
  concluded: false,
  courseEndDate: null,
}

const router = useRouter()
const route = useRoute()
const subjectStore = useSubjectStore()
const statsStore = useStatsStore()
const authStore = useAuthStore()
const syncStore = useSyncStore()
const sourceStore = useSourceStore()
const assetStore = useAssetStore()
const reviewStore = useReviewStore()

const showSubjectModal = ref(false)
const subjectPopoverAnchor = ref<SubjectPopoverAnchor | null>(null)
const selectedSubjectForEdit = ref<Subject | null>(null)
const isSavingSubject = ref(false)
const isUpdatingReviewSetting = ref(false)

const selectedSubjectForEditPayload = computed(() => {
  if (!selectedSubjectForEdit.value) return undefined
  const setting = reviewStore.subjectSettingsBySubjectId[selectedSubjectForEdit.value.id]
  return {
    ...selectedSubjectForEdit.value,
    courseEndDate: setting?.courseEndDate ?? subjectMasteryMap.value[selectedSubjectForEdit.value.id]?.courseEndDate ?? null,
  }
})

const searchQuery = ref('')
const activeFilter = ref<SubjectFilterMode>('all')
const activeSort = ref<SubjectSortMode>('default')
const isSortMenuOpen = ref(false)
const sortDropdownRef = ref<HTMLElement | null>(null)

const subjectMasteryMap = ref<Record<string, SubjectMasteryStats>>({})
const recentEntries = ref<RecentLearningEntry[]>([])
const selectedSubjectId = ref<string | null>(null)

const sortOptions = computed<Array<{ value: SubjectSortMode; label: string }>>(() => [
  { value: 'default', label: t({ 'zh-CN': '默认顺序', en: 'Custom order', ja: '標準順' }) },
  { value: 'due', label: t({ 'zh-CN': '待复习优先', en: 'Due first', ja: '復習優先' }) },
  { value: 'recent', label: t({ 'zh-CN': '最近学习', en: 'Recent', ja: '最近の学習' }) },
  { value: 'mastery', label: t({ 'zh-CN': '掌握度', en: 'Mastery', ja: '習熟度' }) },
])

const currentSortLabel = computed(() => {
  return sortOptions.value.find((item) => item.value === activeSort.value)?.label || sortOptions.value[0].label
})

const selectSort = (mode: SubjectSortMode) => {
  activeSort.value = mode
  isSortMenuOpen.value = false
}

const resetFilters = () => {
  searchQuery.value = ''
  activeFilter.value = 'all'
}

const refreshRecentEntries = () => {
  const scope = authStore.user?.id && authStore.serverDeviceId
    ? { userId: authStore.user.id, serverDeviceId: authStore.serverDeviceId }
    : null
  recentEntries.value = readRecentLearningEntries(scope)
}

const handleRecentLearningUpdated = (event: Event) => {
  const detail = (event as CustomEvent<{ userId?: string; serverDeviceId?: string } | undefined>)?.detail
  if (detail && (detail.userId !== authStore.user?.id || detail.serverDeviceId !== authStore.serverDeviceId)) {
    return
  }
  refreshRecentEntries()
}

const subjectLastActivityMap = computed<Record<string, number>>(() => {
  const map: Record<string, number> = {}
  for (const entry of recentEntries.value) {
    const prev = map[entry.subjectId] ?? 0
    if (entry.openedAt > prev) {
      map[entry.subjectId] = entry.openedAt
    }
  }
  return map
})

const getSubjectProportions = (subj: Subject): SubjectMasteryStats => {
  if (subj?.id && subjectMasteryMap.value[subj.id]) {
    return subjectMasteryMap.value[subj.id]
  }
  return defaultMasteryStats
}

const getMasteryPercent = (subj: Subject): number => {
  return getSubjectProportions(subj).masteredPercent
}

const dueSubjectsCount = computed(() => {
  return subjectStore.subjects.filter((subj) => {
    const props = getSubjectProportions(subj)
    return !props.concluded && props.dueCount > 0
  }).length
})

const filteredSubjects = computed(() => {
  const q = searchQuery.value.trim().toLowerCase()
  const baseWithIndex = subjectStore.subjects
    .map((subject, index) => ({ subject, index }))
    .filter(({ subject }) => {
      if (q) {
        const nameMatch = (subject.name || '').toLowerCase().includes(q)
        const descMatch = (subject.description || '').toLowerCase().includes(q)
        if (!nameMatch && !descMatch) return false
      }
      if (activeFilter.value === 'due') {
        const props = getSubjectProportions(subject)
        if (props.concluded || props.dueCount <= 0) return false
      }
      return true
    })

  if (activeSort.value === 'default') {
    return baseWithIndex.map((entry) => entry.subject)
  }

  return [...baseWithIndex]
    .sort((left, right) => {
      if (activeSort.value === 'due') {
        const a = getSubjectProportions(left.subject)
        const b = getSubjectProportions(right.subject)
        if (b.dueCount !== a.dueCount) return b.dueCount - a.dueCount
        if (b.reviewingCount !== a.reviewingCount) return b.reviewingCount - a.reviewingCount
        if (b.pendingCount !== a.pendingCount) return b.pendingCount - a.pendingCount
        return left.index - right.index
      }
      if (activeSort.value === 'recent') {
        const aTime = subjectLastActivityMap.value[left.subject.id]
          ?? (Date.parse(left.subject.updatedAt || left.subject.createdAt || '') || 0)
        const bTime = subjectLastActivityMap.value[right.subject.id]
          ?? (Date.parse(right.subject.updatedAt || right.subject.createdAt || '') || 0)
        if (bTime !== aTime) return bTime - aTime
        return left.index - right.index
      }
      const aStats = getSubjectProportions(left.subject)
      const bStats = getSubjectProportions(right.subject)
      const aHasBlocks = aStats.total > 0 ? 1 : 0
      const bHasBlocks = bStats.total > 0 ? 1 : 0
      if (bHasBlocks !== aHasBlocks) return bHasBlocks - aHasBlocks
      if (bStats.masteredPercent !== aStats.masteredPercent) return bStats.masteredPercent - aStats.masteredPercent
      if (bStats.total !== aStats.total) return bStats.total - aStats.total
      return left.index - right.index
    })
    .map((entry) => entry.subject)
})

const selectedSubject = computed(() => {
  if (!selectedSubjectId.value) return null
  return filteredSubjects.value.find((item) => item.id === selectedSubjectId.value) ?? null
})

const isSelectedSubjectEmpty = computed(() => {
  const subj = selectedSubject.value
  if (!subj) return false
  return (subj.fileCount || 0) === 0
    && (subj.blockCount || 0) === 0
    && (subj.taskCount || 0) === 0
    && (subj.noteCount || 0) === 0
})

const subjectListRef = ref<HTMLElement | null>(null)
const detailColumnRef = ref<HTMLElement | null>(null)
const activeIndicatorStyle = ref<Record<string, string> | null>(null)
const activeIndicatorReady = ref(false)
const subjectSwitchDirection = ref<'forward' | 'backward'>('forward')
let indicatorRafId: number | null = null
let listResizeObserver: ResizeObserver | null = null

const syncActiveIndicator = () => {
  if (typeof window === 'undefined') return
  const listEl = subjectListRef.value
  const selectedCard = listEl?.querySelector<HTMLElement>('.subject-card.is-selected') ?? null
  if (!selectedCard) {
    activeIndicatorStyle.value = null
    return
  }
  const top = selectedCard.offsetTop + 10
  const height = Math.max(16, selectedCard.offsetHeight - 20)
  activeIndicatorStyle.value = {
    transform: `translateY(${top}px)`,
    height: `${height}px`,
  }
  if (!activeIndicatorReady.value) {
    const enableTransition = () => {
      if (disposed) return
      activeIndicatorReady.value = true
      indicatorRafId = null
    }
    if (typeof requestAnimationFrame === 'function') {
      if (indicatorRafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(indicatorRafId)
      }
      indicatorRafId = requestAnimationFrame(enableTransition)
      return
    }
    enableTransition()
  }
}

watch(subjectListRef, (el) => {
  listResizeObserver?.disconnect()
  listResizeObserver = null
  if (!el || typeof ResizeObserver === 'undefined') return
  listResizeObserver = new ResizeObserver(() => {
    syncActiveIndicator()
  })
  listResizeObserver.observe(el)
  void nextTick(syncActiveIndicator)
})

watch(
  [selectedSubjectId, filteredSubjects, subjectMasteryMap],
  () => {
    void nextTick(syncActiveIndicator)
  },
  { immediate: true },
)

const selectSubject = (subjectId: string) => {
  const prevId = selectedSubjectId.value
  if (prevId && prevId !== subjectId) {
    const visible = filteredSubjects.value
    const prevIndex = visible.findIndex((item) => item.id === prevId)
    const nextIndex = visible.findIndex((item) => item.id === subjectId)
    subjectSwitchDirection.value = prevIndex >= 0 && nextIndex >= 0 && nextIndex < prevIndex
      ? 'backward'
      : 'forward'
  }
  selectedSubjectId.value = subjectId
  if (detailColumnRef.value && detailColumnRef.value.scrollTop > 0) {
    detailColumnRef.value.scrollTo({ top: 0, behavior: 'smooth' })
  }
}

const openSubjectWorkspace = (subjectId: string) => {
  void router.push(`/subject/${encodeURIComponent(subjectId)}`)
}

const openSubjectReview = (subjectId: string) => {
  void router.push({
    path: `/subject/${encodeURIComponent(subjectId)}`,
    query: { view: 'review', reviewState: 'due' },
  })
}

watch(
  () => route.query.subjectId,
  (val) => {
    const requested = typeof val === 'string' ? val.trim() : ''
    if (requested && filteredSubjects.value.some((item) => item.id === requested)) {
      selectedSubjectId.value = requested
    }
  },
  { immediate: true },
)

watch(
  [filteredSubjects, () => subjectStore.subjects],
  ([visible, allSubjects]) => {
    if (allSubjects.length === 0) {
      selectedSubjectId.value = null
      return
    }
    const requested = typeof route.query.subjectId === 'string' ? route.query.subjectId.trim() : ''
    if (requested && visible.some((item) => item.id === requested) && !selectedSubjectId.value) {
      selectedSubjectId.value = requested
      return
    }
    if (visible.length > 0) {
      if (!selectedSubjectId.value || !visible.some((item) => item.id === selectedSubjectId.value)) {
        selectedSubjectId.value = visible[0].id
      }
      return
    }
    selectedSubjectId.value = null
  },
  { immediate: true },
)

let isLoadingMastery = false
let masteryPending = false
let masteryGeneration = 0
let disposed = false

const loadSubjectMasteryData = async () => {
  const generation = ++masteryGeneration
  const list = subjectStore.subjects
  if (disposed) return
  if (list.length === 0) {
    subjectMasteryMap.value = {}
    return
  }
  if (isLoadingMastery) {
    masteryPending = true
    return
  }
  isLoadingMastery = true
  try {
    const loginGeneration = authStore.loginGeneration
    const userId = authStore.user?.id
    const deviceId = authStore.serverDeviceId
    if (!userId || !deviceId || !authStore.isAuthenticated) {
      return
    }

    const [summaryMap, settingsMap] = await Promise.all([
      reviewStore.loadAllSubjectsReviewSummary(),
      typeof reviewStore.loadAllSubjectSettings === 'function'
        ? reviewStore.loadAllSubjectSettings().catch((): Record<string, ReviewSubjectSetting> => ({}))
        : Promise.resolve<Record<string, ReviewSubjectSetting>>({}),
    ])
    const todayLocalDate = formatLocalDate(Date.now())

    const nextMap: Record<string, SubjectMasteryStats> = {}
    for (const subj of list) {
      const s = summaryMap[subj.id]
      const setting = settingsMap[subj.id] ?? null
      const courseEndDate = setting?.courseEndDate ?? s?.courseEndDate ?? null
      const concluded = isSubjectConcluded(
        { courseEndDate, concluded: setting?.concluded ?? s?.concluded ?? false },
        todayLocalDate,
      )
      if (!s || s.totalCount === 0) {
        nextMap[subj.id] = { ...defaultMasteryStats, dueCount: 0, concluded, courseEndDate }
        continue
      }
      const total = s.totalCount
      const dist = computeMasteryDistribution(s.pendingLearningCount, s.reviewingCount, s.masteredCount)
      nextMap[subj.id] = {
        masteredPercent: dist.masteredPct,
        pendingPct: dist.pendingPct,
        reviewingPct: dist.reviewingPct,
        masteredPct: dist.masteredPct,
        pendingCount: s.pendingLearningCount,
        reviewingCount: s.reviewingCount,
        masteredCount: s.masteredCount,
        dueCount: concluded ? 0 : s.dueCount,
        total,
        concluded,
        courseEndDate,
      }
    }
    if (disposed || generation !== masteryGeneration || loginGeneration !== authStore.loginGeneration
      || userId !== authStore.user?.id || deviceId !== authStore.serverDeviceId
      || !authStore.isAuthenticated || list !== subjectStore.subjects) return
    subjectMasteryMap.value = nextMap
  } catch (e) {
    console.error('Failed to load subject mastery:', e)
  } finally {
    isLoadingMastery = false
    if (masteryPending) {
      masteryPending = false
      void loadSubjectMasteryData()
    }
  }
}

const handleDocumentClick = (event: MouseEvent) => {
  if (!isSortMenuOpen.value) return
  const target = event.target as Node | null
  if (sortDropdownRef.value && target && sortDropdownRef.value.contains(target)) return
  isSortMenuOpen.value = false
}

const handleKeydown = (event: KeyboardEvent) => {
  if (event.isComposing || event.keyCode === 229 || hasOpenModals() || hasVisibleExternalOverlay()) return
  if (event.key === 'Escape' && isSortMenuOpen.value) {
    isSortMenuOpen.value = false
  }
}

let stopProjectionSubscription: (() => void) | null = null
let dueRefreshTimer: number | null = null

const refreshDueMasteryOnTick = () => {
  if (disposed || !authStore.isAuthenticated) return
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
  void loadSubjectMasteryData()
}

const notifyRejectedSubjectCreates = () => {
  if (disposed || !authStore.isAuthenticated) return
  const rejectedList = typeof subjectStore.consumeRejectedSubjectCreates === 'function'
    ? subjectStore.consumeRejectedSubjectCreates()
    : []
  for (const rejected of rejectedList) {
    const rejectedName = rejected.name?.trim()
    ElNotification({
      title: t({ 'zh-CN': '新建学科未同步成功', en: 'Subject create could not sync', ja: '新規科目の同期に失敗しました' }),
      message: rejectedName
        ? t({
          'zh-CN': '「{name}」未能保存到云端（{code}），已从列表移除。',
          en: '“{name}” could not be synced ({code}) and was removed.',
          ja: '「{name}」をクラウドに保存できず（{code}）、一覧から削除されました。',
        }, { name: rejectedName, code: rejected.code ?? 'REJECTED' })
        : t({
          'zh-CN': '新建学科未能保存到云端（{code}），已从列表移除。',
          en: 'The new subject could not be synced ({code}) and was removed.',
          ja: '新規科目をクラウドに保存できず（{code}）、一覧から削除されました。',
        }, { code: rejected.code ?? 'REJECTED' }),
      type: 'warning',
      position: 'top-right',
    })
  }
}

onMounted(async () => {
  window.addEventListener(RECENT_LEARNING_EVENT, handleRecentLearningUpdated)
  window.addEventListener('focus', refreshDueMasteryOnTick)
  if (typeof window.setInterval === 'function') {
    dueRefreshTimer = window.setInterval(refreshDueMasteryOnTick, 60_000)
  }
  document.addEventListener('click', handleDocumentClick)
  window.addEventListener('keydown', handleKeydown)
  window.addEventListener('resize', syncActiveIndicator)
  void nextTick(syncActiveIndicator)
  stopProjectionSubscription = subscribeProjectionChange((change) => {
    if (disposed) return
    if (change.origin === 'reset') {
      resetHallTransientState()
      refreshRecentEntries()
      return
    }
    if (!authStore.isAuthenticated) return
    if (change.resourceTypes.has('REVIEW_STATE') || change.resourceTypes.has('KNOWLEDGE_BLOCK')) {
      void loadSubjectMasteryData()
    }
  })
  notifyRejectedSubjectCreates()
  refreshRecentEntries()
  const mountLoginGen = authStore.loginGeneration
  const subjectsBeforeLoad = subjectStore.subjects
  try {
    await subjectStore.loadSubjects()
  } catch (error) {
    console.error('[SubjectHall] Failed to load subjects:', error)
    return
  }
  if (disposed || authStore.loginGeneration !== mountLoginGen) return
  notifyRejectedSubjectCreates()
  if (subjectStore.subjects === subjectsBeforeLoad) {
    await loadSubjectMasteryData()
  }
})

onUnmounted(() => {
  disposed = true
  masteryGeneration += 1
  if (closeSubjectModalTimer !== null) {
    clearTimeout(closeSubjectModalTimer)
    closeSubjectModalTimer = null
  }
  if (dueRefreshTimer !== null && typeof window.clearInterval === 'function') {
    window.clearInterval(dueRefreshTimer)
    dueRefreshTimer = null
  }
  if (indicatorRafId !== null && typeof cancelAnimationFrame === 'function') {
    cancelAnimationFrame(indicatorRafId)
    indicatorRafId = null
  }
  listResizeObserver?.disconnect()
  listResizeObserver = null
  hideZenTooltip()
  stopProjectionSubscription?.()
  stopProjectionSubscription = null
  window.removeEventListener('focus', refreshDueMasteryOnTick)
  window.removeEventListener(RECENT_LEARNING_EVENT, handleRecentLearningUpdated)
  document.removeEventListener('click', handleDocumentClick)
  window.removeEventListener('keydown', handleKeydown)
  window.removeEventListener('resize', syncActiveIndicator)
})

watch(
  () => subjectStore.rejectedSubjectCreates?.length ?? 0,
  (count) => {
    if (count > 0) notifyRejectedSubjectCreates()
  },
)

watch(
  () => subjectStore.subjects,
  () => {
    void loadSubjectMasteryData()
  },
  { deep: false },
)

watch(
  () => [syncStore.isSyncing, authStore.loginGeneration, authStore.user?.id, authStore.serverDeviceId] as const,
  ([syncing, gen, uid, dev], [prevSyncing, prevGen, prevUid, prevDev]) => {
    if (prevSyncing && !syncing && gen === prevGen && uid === prevUid && dev === prevDev && authStore.isAuthenticated) {
      void loadSubjectMasteryData()
    }
  },
)

const openCreateSubject = (
  subject: Subject | null,
  event?: Event,
  placement: NonNullable<SubjectPopoverAnchor['placement']> = 'right',
) => {
  if (isSavingSubject.value) return
  const isSameTarget = showSubjectModal.value
    && ((subject === null && selectedSubjectForEdit.value === null)
      || (subject !== null && selectedSubjectForEdit.value?.id === subject.id))
  if (isSameTarget) {
    closeCreateSubject()
    return
  }
  const triggerEl = event && typeof HTMLElement !== 'undefined'
    ? event.currentTarget instanceof HTMLElement
      ? event.currentTarget
      : event.target instanceof HTMLElement
        ? event.target.closest('[data-subject-popover-trigger]')
        : null
    : null
  subjectPopoverAnchor.value = null
  if (triggerEl && typeof HTMLElement !== 'undefined' && triggerEl instanceof HTMLElement) {
    const rect = triggerEl.getBoundingClientRect()
    subjectPopoverAnchor.value = {
      top: rect.top,
      left: rect.left,
      right: rect.right,
      bottom: rect.bottom,
      placement,
    }
  }
  selectedSubjectForEdit.value = subject
  showSubjectModal.value = true
}

let closeSubjectModalTimer: ReturnType<typeof setTimeout> | null = null

const closeCreateSubject = () => {
  if (isSavingSubject.value) return
  showSubjectModal.value = false
  if (closeSubjectModalTimer !== null) {
    clearTimeout(closeSubjectModalTimer)
    closeSubjectModalTimer = null
  }
  closeSubjectModalTimer = setTimeout(() => {
    closeSubjectModalTimer = null
    if (!disposed && !showSubjectModal.value) {
      selectedSubjectForEdit.value = null
      subjectPopoverAnchor.value = null
    }
  }, 240)
}

const handleSaveSubject = async (formData: SubjectFormSubmission) => {
  if (isSavingSubject.value) return
  const loginGeneration = authStore.loginGeneration
  isSavingSubject.value = true
  let closeAfterSave = false
  let createdSubjectId: string | null = null
  try {
    if (formData.id) {
      const existing = subjectStore.subjects.find(s => s.id === formData.id)
      if (!existing) {
        ElNotification({
          title: t({ 'zh-CN': '无法保存学科空间', en: 'Could not save subject', ja: '科目を保存できません' }),
          message: t({ 'zh-CN': '该学科已不存在，请刷新后重试。', en: 'This subject no longer exists. Refresh and try again.', ja: 'この科目はすでに削除されています。更新してから再試行してください。' }),
          type: 'error',
          position: 'top-right',
        })
        return
      }
      await subjectStore.updateSubject({
        ...existing,
        name: formData.name,
        description: formData.description,
        iconKey: formData.icon,
        version: existing.version,
      })
      if (authStore.loginGeneration !== loginGeneration) return
      if (formData.courseEndDate !== undefined && typeof reviewStore.updateSubjectSettings === 'function') {
        const currentSetting = reviewStore.subjectSettingsBySubjectId[existing.id]
        const prevDate = currentSetting?.courseEndDate ?? subjectMasteryMap.value[existing.id]?.courseEndDate ?? null
        const nextDate = formData.courseEndDate ?? null
        if (nextDate !== prevDate) {
          const todayLocalDate = formatLocalDate(Date.now())
          const wasExpiredOnly = !currentSetting?.concluded && Boolean(prevDate && todayLocalDate > prevDate)
          await reviewStore.updateSubjectSettings(existing.id, {
            courseEndDate: nextDate,
            concluded: currentSetting?.concluded ?? (wasExpiredOnly ? false : (subjectMasteryMap.value[existing.id]?.concluded ?? false)),
          })
          if (authStore.loginGeneration !== loginGeneration) return
        }
      }
      closeAfterSave = true
    } else {
      createdSubjectId = await subjectStore.addSubject(formData.name, formData.description, formData.icon)
      if (authStore.loginGeneration !== loginGeneration) return
      if (createdSubjectId && formData.courseEndDate && typeof reviewStore.updateSubjectSettings === 'function') {
        await reviewStore.updateSubjectSettings(createdSubjectId, {
          courseEndDate: formData.courseEndDate,
          concluded: false,
        })
        if (authStore.loginGeneration !== loginGeneration) return
      }
      closeAfterSave = true
    }
  } catch (e) {
    if (disposed || authStore.loginGeneration !== loginGeneration) return
    const duplicateName = e instanceof Error && e.message === 'SUBJECT_NAME_ALREADY_EXISTS'
    if (!duplicateName) console.error('Failed to save subject:', e)
    ElNotification({
      title: t({ 'zh-CN': '学科空间保存失败', en: 'Could not save subject', ja: '科目を保存できませんでした' }),
      message: duplicateName ? t({ 'zh-CN': '已有同名学科，请更换名称后重试。', en: 'A subject with this name already exists. Choose another name and try again.', ja: '同じ名前の科目があります。別の名前で再試行してください。' }) : t({ 'zh-CN': '更改未能保存，请重试。表单内容仍保留。', en: 'Your changes were kept in the form. Try saving again.', ja: '入力内容は保持されています。もう一度保存してください。' }),
      type: 'error',
      position: 'top-right',
    })
  } finally {
    if (authStore.loginGeneration === loginGeneration) {
      isSavingSubject.value = false
    }
  }
  if (!disposed && closeAfterSave && authStore.loginGeneration === loginGeneration) {
    closeCreateSubject()
    if (createdSubjectId) {
      activeFilter.value = 'all'
      searchQuery.value = ''
      selectedSubjectId.value = createdSubjectId
    }
    void loadSubjectMasteryData()
  }
}

const toggleSubjectConcluded = async (subjectId: string) => {
  if (isUpdatingReviewSetting.value || !subjectId) return
  const current = subjectMasteryMap.value[subjectId]
  const setting = reviewStore.subjectSettingsBySubjectId[subjectId]
  const todayLocalDate = formatLocalDate(Date.now())
  const currentlyConcluded = current?.concluded ?? isSubjectConcluded(setting, todayLocalDate)
  const existingEndDate = setting?.courseEndDate ?? current?.courseEndDate ?? null
  const nextConcluded = !currentlyConcluded
  const nextCourseEndDate = nextConcluded
    ? existingEndDate
    : (existingEndDate && todayLocalDate > existingEndDate ? null : existingEndDate)
  const loginGeneration = authStore.loginGeneration
  isUpdatingReviewSetting.value = true
  try {
    await reviewStore.updateSubjectSettings(subjectId, {
      courseEndDate: nextCourseEndDate,
      concluded: nextConcluded,
    })
    if (disposed || loginGeneration !== authStore.loginGeneration) return
    await loadSubjectMasteryData()
  } catch (error) {
    if (error instanceof SyncScopeChangedError || disposed || loginGeneration !== authStore.loginGeneration) return
    console.error('Failed to update subject review settings:', error)
    ElNotification({
      title: t({ 'zh-CN': '结课状态更新失败', en: 'Could not update course status', ja: '修了状態を更新できませんでした' }),
      message: error instanceof Error ? error.message : t({ 'zh-CN': '请稍后重试。', en: 'Please try again later.', ja: '後でもう一度お試しください。' }),
      type: 'error',
      position: 'top-right',
    })
  } finally {
    if (loginGeneration === authStore.loginGeneration) {
      isUpdatingReviewSetting.value = false
    }
  }
}

// ===== 删除确认弹窗（明示关联资料 / 知识块 / 任务 / 笔记数） =====
const showDeleteModal = ref(false)
const subjectPendingDelete = ref<Subject | null>(null)
const deleteImpactCounts = ref<SubjectDeleteImpactCounts>({ fileCount: 0, blockCount: 0, taskCount: 0, noteCount: 0 })
const isLoadingDeleteImpact = ref(false)
const deleteImpactLoadError = ref(false)
const isDeletingSubject = ref(false)
let deleteImpactGeneration = 0

const closeDeleteModal = () => {
  if (isDeletingSubject.value) return
  deleteImpactGeneration += 1
  showDeleteModal.value = false
  subjectPendingDelete.value = null
  isLoadingDeleteImpact.value = false
  deleteImpactLoadError.value = false
}

const confirmDeleteSubject = async (subject: Subject) => {
  if (isDeletingSubject.value) return
  const generation = ++deleteImpactGeneration
  const loginGeneration = authStore.loginGeneration
  const userId = authStore.user?.id
  const deviceId = authStore.serverDeviceId

  subjectPendingDelete.value = subject
  deleteImpactLoadError.value = false
  deleteImpactCounts.value = {
    fileCount: subject.fileCount || 0,
    blockCount: subject.blockCount || 0,
    taskCount: subject.taskCount || 0,
    noteCount: subject.noteCount || 0,
  }
  showDeleteModal.value = true

  if (!userId || !deviceId || !authStore.isAuthenticated) {
    isLoadingDeleteImpact.value = false
    return
  }

  isLoadingDeleteImpact.value = true
  try {
    const counts = await subjectStore.getSubjectDeleteImpact(subject.id)
    if (disposed || generation !== deleteImpactGeneration || loginGeneration !== authStore.loginGeneration
      || userId !== authStore.user?.id || deviceId !== authStore.serverDeviceId
      || subjectPendingDelete.value?.id !== subject.id) {
      return
    }
    deleteImpactCounts.value = counts
  } catch (error) {
    console.warn('[SubjectHall] Failed to collect subject delete impact:', error)
    if (!disposed && generation === deleteImpactGeneration && loginGeneration === authStore.loginGeneration
      && userId === authStore.user?.id && deviceId === authStore.serverDeviceId
      && subjectPendingDelete.value?.id === subject.id) {
      deleteImpactLoadError.value = true
    }
  } finally {
    if (generation === deleteImpactGeneration && loginGeneration === authStore.loginGeneration) {
      isLoadingDeleteImpact.value = false
    }
  }
}

const executeDeleteSubject = async () => {
  const target = subjectPendingDelete.value
  if (!target || isDeletingSubject.value) return
  const loginGeneration = authStore.loginGeneration
  isDeletingSubject.value = true
  try {
    await subjectStore.deleteSubject(target.id)
    if (disposed || loginGeneration !== authStore.loginGeneration) return
    statsStore.invalidateSubjectStats(target.id)
    showDeleteModal.value = false
    subjectPendingDelete.value = null
    ElNotification({
      title: t({ 'zh-CN': '学科已删除', en: 'Subject deleted', ja: '科目を削除しました' }),
      message: t({
        'zh-CN': '「{name}」及关联资料、知识块、笔记与任务已删除。',
        en: '“{name}” and its linked sources, blocks, notes, and tasks were deleted.',
        ja: '科目「{name}」と関連資料・知識ブロック・ノート・タスクを削除しました。',
      }, { name: target.name }),
      type: 'success',
      position: 'top-right',
    })
  } catch (error: unknown) {
    if (disposed || loginGeneration !== authStore.loginGeneration) return
    console.error('Failed to delete subject:', error)
    ElNotification({
      title: t({ 'zh-CN': '删除学科失败', en: 'Could not delete subject', ja: '科目を削除できませんでした' }),
      message: error instanceof Error ? error.message : t({ 'zh-CN': '删除未能完成，请重试。', en: 'Delete failed. Try again.', ja: '削除に失敗しました。もう一度お試しください。' }),
      type: 'error',
      position: 'top-right',
    })
  } finally {
    if (!disposed && authStore.loginGeneration === loginGeneration) {
      isDeletingSubject.value = false
    }
  }
}

// ===== 零资料学科直接导入第一份资料 =====
const showFileImportModal = ref(false)
const statsPaneRef = ref<InstanceType<typeof SubjectStatsPane> | null>(null)
const isImportingFile = ref(false)
const importProgress = ref(0)
const importStage = ref('')
let importAttemptGeneration = 0

const openFirstImportDialog = () => {
  if (!selectedSubject.value || isImportingFile.value) return
  importProgress.value = 0
  importStage.value = ''
  showFileImportModal.value = true
}

const handleImportFileCancel = () => {
  if (isImportingFile.value) return
  importProgress.value = 0
  importStage.value = ''
}

const handleImportFileSubmit = async (payload: { file: File; name: string; subjectId: string }) => {
  const createdTitle = sanitizeRegistrationTitle(payload.name)
  if (!payload.file || !payload.subjectId || !isValidRegistrationTitle(payload.name, createdTitle) || isImportingFile.value) return
  const loginGeneration = authStore.loginGeneration
  const submitUserId = authStore.user?.id
  const submitDeviceId = authStore.serverDeviceId
  const attemptGen = ++importAttemptGeneration
  const isCurrentSubmitScope = () => !disposed
    && authStore.loginGeneration === loginGeneration
    && attemptGen === importAttemptGeneration
  const cleanupScope = submitUserId && submitDeviceId ? { userId: submitUserId, serverDeviceId: submitDeviceId } : undefined
  try {
    validateUploadFile(payload.file)
  } catch (error: unknown) {
    ElNotification({
      title: t({ 'zh-CN': '文件校验失败', en: 'File validation failed', ja: 'ファイル検証に失敗しました' }),
      message: error instanceof Error ? error.message : t({ 'zh-CN': '请检查文件格式与大小', en: 'Check file format and size', ja: 'ファイル形式とサイズを確認してください' }),
      type: 'error',
      position: 'top-right',
    })
    return
  }

  isImportingFile.value = true
  importProgress.value = 5
  importStage.value = t({ 'zh-CN': '正在保存本地文件…', en: 'Saving local file…', ja: 'ローカルファイルを保存中…' })
  try {
    const result = await uploadAndRegisterFileSource({
      file: payload.file,
      subjectId: payload.subjectId,
      title: createdTitle,
      assetStore,
      sourceStore,
      cleanupScope,
      isScopeActive: isCurrentSubmitScope,
      onUploadProgress: (percent, stage) => {
        if (!isCurrentSubmitScope()) return
        importProgress.value = percent < 100 ? Math.round(percent * 0.7) : 70
        importStage.value = stage
      },
      onBeforeCreateSource: () => {
        importProgress.value = 80
        importStage.value = t({ 'zh-CN': '正在关联学科资料…', en: 'Linking file to subject…', ja: '科目に関連付け中…' })
      },
    })
    if (result.status === 'stale' || !isCurrentSubmitScope()) {
      if (!disposed && authStore.loginGeneration !== loginGeneration) {
        showFileImportModal.value = false
      }
      return
    }
    const sourceId = result.sourceId

    const scope = submitUserId && submitDeviceId
      ? { userId: submitUserId, serverDeviceId: submitDeviceId }
      : null
    recordRecentFileVisit(scope, payload.subjectId, sourceId)
    refreshRecentEntries()

    importProgress.value = 95
    importStage.value = t({ 'zh-CN': '正在刷新学科数据…', en: 'Refreshing subject…', ja: '科目を更新中…' })
    await Promise.all([
      sourceStore.loadSources().catch(() => undefined),
      subjectStore.loadSubjects().catch(() => undefined),
    ])
    if (!isCurrentSubmitScope()) {
      if (!disposed && authStore.loginGeneration !== loginGeneration) {
        showFileImportModal.value = false
      }
      return
    }
    statsStore.invalidateSubjectStats(payload.subjectId)
    void statsPaneRef.value?.reload().catch(() => undefined)

    importProgress.value = 100
    importStage.value = t({ 'zh-CN': '导入完成', en: 'Import complete', ja: '取り込み完了' })
    showFileImportModal.value = false
    ElNotification({
      title: t({ 'zh-CN': '已导入资料', en: 'File imported', ja: '資料を取り込みました' }),
      message: t({ 'zh-CN': '「{name}」已归档至所选学科。', en: '“{name}” has been added to the subject.', ja: '「{name}」を科目に追加しました。' }, { name: createdTitle }),
      type: 'success',
      position: 'top-right',
    })
  } catch (error: unknown) {
    if (!disposed && authStore.loginGeneration !== loginGeneration) {
      showFileImportModal.value = false
      return
    }
    if (!isCurrentSubmitScope()) return
    console.error('导入资料失败', error)
    importProgress.value = 0
    importStage.value = ''
    ElNotification({
      title: t({ 'zh-CN': '导入资料失败', en: 'Could not import file', ja: '資料を取り込めませんでした' }),
      message: error instanceof Error ? error.message : t({ 'zh-CN': '导入失败，请重试', en: 'Import failed. Try again.', ja: '取り込みに失敗しました。もう一度お試しください。' }),
      type: 'error',
      position: 'top-right',
    })
  } finally {
    if (authStore.loginGeneration === loginGeneration && attemptGen === importAttemptGeneration) {
      isImportingFile.value = false
    }
  }
}

// ===== 自定义浅色悬浮提示 =====
const { zenTooltip, zenTooltipStyle, hideZenTooltip, showZenTooltip } = useZenTooltip({ maxWidth: 240 })

const resetHallTransientState = () => {
  if (closeSubjectModalTimer !== null) {
    clearTimeout(closeSubjectModalTimer)
    closeSubjectModalTimer = null
  }
  masteryGeneration += 1
  isLoadingMastery = false
  masteryPending = false
  subjectMasteryMap.value = {}
  deleteImpactGeneration += 1
  showDeleteModal.value = false
  subjectPendingDelete.value = null
  isLoadingDeleteImpact.value = false
  deleteImpactLoadError.value = false
  isDeletingSubject.value = false
  showSubjectModal.value = false
  subjectPopoverAnchor.value = null
  selectedSubjectForEdit.value = null
  isSavingSubject.value = false
  isSortMenuOpen.value = false
  showFileImportModal.value = false
  importAttemptGeneration += 1
  isImportingFile.value = false
  importProgress.value = 0
  importStage.value = ''
  hideZenTooltip()
}

watch(
  () => [authStore.loginGeneration, authStore.user?.id, authStore.serverDeviceId],
  () => {
    resetHallTransientState()
    searchQuery.value = ''
    activeFilter.value = 'all'
    selectedSubjectId.value = null
    refreshRecentEntries()
    void loadSubjectMasteryData()
  },
  { flush: 'sync' },
)
</script>

<style scoped>
.hall-container {
  position: relative;
  height: 100%;
  width: 100%;
  overflow: hidden;
  background: var(--canvas-bg);
  padding-block: calc(clamp(26px, 3vh, 36px) - var(--card-padding-reduction));
  padding-inline: calc(clamp(30px, 3.2vw, 52px) - var(--card-padding-reduction));
  box-sizing: border-box;

  --canvas-bg: #F7F6F3;
  --color-primary-accent: #6B7B5C;
  --color-primary-accent-hover: #5B6B4D;
  --accent-text-emphasis: #4F6338;
  --color-primary-light: rgba(107, 123, 92, 0.12);
  --olive-accent: #6B7B5C;
  --olive-solid-bg: #6B7B5C;
  --olive-solid-hover: #5B6B4D;
  --surface-card: #FFFFFF;
  --surface-subtle: #F4F3EF;
  --hairline-divider: #F2F1EC;
  --review-bar-new-bg: #E5E3DB;
  --card-border-subtle: #ECEAE4;
  --card-shadow-minimal: 0 1px 3px rgba(0, 0, 0, 0.025);
  --card-shadow-hover: 0 4px 12px rgba(0, 0, 0, 0.05);
  --ink-primary: #2C2E2B;
  --ink-secondary: #5C5B56;
  --ink-muted: #8A8882;
  --due-accent: #A97B48;
  --due-tint: rgba(196, 154, 108, 0.14);
}

html.dark .hall-container {
  --canvas-bg: #181816;
  --color-primary-accent: #8B9A6E;
  --color-primary-accent-hover: #9CAB80;
  --accent-text-emphasis: #C5D4B7;
  --color-primary-light: rgba(139, 154, 110, 0.16);
  --olive-accent: #8B9A6E;
  --olive-solid-bg: #5E6E4F;
  --olive-solid-hover: #6D7E5C;
  --surface-card: #22211F;
  --surface-subtle: rgba(255, 255, 255, 0.06);
  --hairline-divider: rgba(255, 255, 255, 0.06);
  --review-bar-new-bg: rgba(255, 255, 255, 0.14);
  --card-border-subtle: rgba(255, 255, 255, 0.07);
  --card-shadow-minimal: 0 1px 3px rgba(0, 0, 0, 0.22);
  --card-shadow-hover: 0 6px 16px rgba(0, 0, 0, 0.34);
  --ink-primary: #ECEAE4;
  --ink-secondary: #C4C1B8;
  --ink-muted: #8E8B83;
  --due-accent: #D7AE7E;
  --due-tint: rgba(215, 174, 126, 0.16);
}

/* Custom Subtle Light Tooltip */
.zen-light-tooltip {
  position: fixed;
  max-width: 240px;
  padding: 6px 10px;
  border-radius: 8px;
  background: var(--surface-card);
  color: var(--ink-primary);
  border: 1px solid var(--card-border-subtle);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.08);
  font-size: 12px;
  font-weight: 500;
  line-height: 1.4;
  white-space: normal;
  word-break: break-word;
  text-align: left;
  pointer-events: none;
  z-index: 70;
}

html.dark .zen-light-tooltip {
  background: #2C2B28;
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.36);
}

.zen-light-tooltip.is-top {
  transform: translate(-50%, -100%);
}

.zen-light-tooltip.is-bottom {
  transform: translate(-50%, 0);
}

/* 空学科全局引导 */
.hall-global-empty {
  height: 100%;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  text-align: center;
  padding: 24px;
}

.hall-global-empty-icon {
  width: 64px;
  height: 64px;
  border-radius: 16px;
  background: var(--color-primary-light);
  color: var(--accent-text-emphasis);
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 18px;
}

.hall-global-empty-title {
  margin: 0 0 8px;
  font-size: calc(20px + var(--ui-font-size-adjustment));
  font-weight: 600;
  color: var(--ink-primary);
  letter-spacing: 0.015em;
}

.hall-global-empty-desc {
  margin: 0 0 22px;
  max-width: 380px;
  font-size: 13px;
  line-height: 1.55;
  color: var(--ink-muted);
}

/* 主从两栏骨架 */
.hall-split {
  display: grid;
  grid-template-columns: minmax(284px, 310px) minmax(0, 1fr);
  gap: calc(clamp(28px, 2.8vw, 44px) - var(--layout-gap-reduction));
  height: 100%;
  min-height: 0;
}

/* ===== 左栏：学科选择器 ===== */
.hall-list-column {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  padding-top: 4px;
}

.hall-list-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 0;
  flex-shrink: 0;
}

.hall-title-wrap {
  display: flex;
  align-items: baseline;
  gap: 10px;
  min-width: 0;
}

.hall-title {
  margin: 0;
  font-size: calc(26px + var(--ui-font-size-adjustment));
  font-weight: 600;
  color: var(--ink-primary);
  letter-spacing: 0.02em;
  line-height: 1.2;
}

.hall-total-count {
  font-size: 12.5px;
  font-weight: 500;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}

.hall-create-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  height: 32px;
  padding: 0 11px;
  border: none;
  border-radius: 9px;
  background: var(--color-primary-light);
  color: var(--accent-text-emphasis);
  font-size: 12.5px;
  font-weight: 600;
  cursor: pointer;
  font-family: inherit;
  flex-shrink: 0;
  transition: background-color 0.15s ease;
}

.hall-create-btn:hover {
  background: rgba(107, 123, 92, 0.2);
}

html.dark .hall-create-btn:hover {
  background: rgba(139, 154, 110, 0.24);
}

/* 搜索栏 */
.hall-search-box {
  position: relative;
  display: flex;
  align-items: center;
  flex-shrink: 0;
}

.search-icon {
  position: absolute;
  left: 11px;
  color: var(--ink-muted);
  pointer-events: none;
  transition: color 0.15s ease;
}

.search-input {
  width: 100%;
  height: 36px;
  padding: 0 32px 0 33px;
  background: var(--surface-card);
  border: 1px solid var(--card-border-subtle);
  border-radius: 10px;
  box-shadow: var(--card-shadow-minimal);
  color: var(--ink-primary);
  font-size: 13px;
  font-family: inherit;
  outline: none;
  box-sizing: border-box;
  transition: border-color 0.15s ease;
}

.search-input::placeholder {
  color: var(--ink-muted);
}

.hall-search-box:focus-within .search-icon {
  color: var(--accent-text-emphasis);
}

.search-input:focus {
  border-color: var(--olive-accent);
}

.search-clear-btn {
  position: absolute;
  right: 8px;
  width: 20px;
  height: 20px;
  border-radius: 50%;
  border: none;
  background: var(--surface-subtle);
  color: var(--ink-muted);
  display: flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  padding: 0;
  transition: color 0.15s ease, background-color 0.15s ease;
}

.search-clear-btn:hover {
  color: var(--ink-primary);
  background: rgba(0, 0, 0, 0.08);
}

html.dark .search-clear-btn:hover {
  background: rgba(255, 255, 255, 0.14);
}

/* 筛选 + 排序工具条 */
.hall-toolbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 0;
  flex-shrink: 0;
}

.hall-filter-tabs {
  display: inline-flex;
  align-items: center;
  gap: 12px;
}

.hall-filter-btn {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  background: none;
  border: none;
  border-bottom: 1.5px solid transparent;
  padding: 3px 0;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--ink-muted);
  cursor: pointer;
  font-family: inherit;
  transition: color 0.15s ease, border-color 0.15s ease;
}

.hall-filter-btn:hover {
  color: var(--ink-primary);
}

.hall-filter-btn.is-active {
  color: var(--ink-primary);
  font-weight: 600;
  border-bottom-color: var(--olive-accent);
}

.filter-count {
  font-size: 11px;
  font-weight: 600;
  color: var(--due-accent);
  font-variant-numeric: tabular-nums;
}

/* 自定义扁平排序下拉 */
.sort-dropdown-wrap {
  position: relative;
}

.sort-trigger-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  height: 26px;
  padding: 0 6px;
  margin-right: -6px;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: var(--ink-secondary);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  font-family: inherit;
  transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}

.sort-trigger-btn:hover {
  background: var(--surface-card);
  border-color: var(--card-border-subtle);
  color: var(--ink-primary);
}

.sort-chevron {
  transition: transform 0.16s ease;
}

.sort-chevron.is-open {
  transform: rotate(180deg);
}

.sort-menu {
  position: absolute;
  right: 0;
  top: calc(100% + 4px);
  min-width: 124px;
  padding: 4px;
  border-radius: 10px;
  background: var(--surface-card);
  border: 1px solid var(--card-border-subtle);
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.08);
  display: flex;
  flex-direction: column;
  gap: 2px;
  z-index: 30;
}

html.dark .sort-menu {
  box-shadow: 0 8px 22px rgba(0, 0, 0, 0.42);
}

.sort-menu-item {
  width: 100%;
  text-align: left;
  padding: 6px 10px;
  border: none;
  border-radius: 7px;
  background: transparent;
  color: var(--ink-secondary);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  font-family: inherit;
  transition: background-color 0.12s ease, color 0.12s ease;
}

.sort-menu-item:hover {
  background: var(--surface-subtle);
  color: var(--ink-primary);
}

.sort-menu-item.is-selected {
  background: var(--color-primary-light);
  color: var(--accent-text-emphasis);
  font-weight: 600;
}

/* 左侧滚动学科列表 */
.subject-list {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding-right: 0;
  padding-bottom: 4px;
}

.subject-active-indicator {
  position: absolute;
  top: 0;
  left: 1px;
  width: 3px;
  border-radius: 0 3px 3px 0;
  background: var(--olive-accent);
  pointer-events: none;
  z-index: 2;
  will-change: transform, height;
}

.subject-active-indicator.is-animated {
  transition: transform 0.28s cubic-bezier(0.22, 1, 0.36, 1), height 0.24s cubic-bezier(0.22, 1, 0.36, 1);
}

.subject-card {
  position: relative;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 12px 14px;
  border-radius: 12px;
  background: var(--surface-card);
  border: 1px solid var(--card-border-subtle);
  box-shadow: var(--card-shadow-minimal);
  cursor: pointer;
  user-select: none;
  flex-shrink: 0;
  transition: border-color 0.2s ease, box-shadow 0.2s ease, background-color 0.2s ease;
}

.subject-card:hover {
  border-color: rgba(107, 123, 92, 0.36);
  box-shadow: var(--card-shadow-hover);
}

.subject-card.is-selected {
  border-color: rgba(107, 123, 92, 0.46);
  box-shadow: var(--card-shadow-minimal);
}

html.dark .subject-card.is-selected {
  background: #282724;
  border-color: rgba(139, 154, 110, 0.46);
}

.subject-row-top {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.subject-name-wrap {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  flex: 1;
}

.subject-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--olive-accent);
  flex-shrink: 0;
}

.subject-name {
  font-size: calc(13.5px + var(--ui-font-size-adjustment));
  font-weight: 600;
  color: var(--ink-primary);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.subject-row-right {
  display: inline-flex;
  align-items: center;
  gap: 0;
  flex-shrink: 0;
}

.due-badge {
  border: none;
  border-radius: 999px;
  padding: 2px 7px;
  background: var(--due-tint);
  color: var(--due-accent);
  font-size: 11px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  cursor: pointer;
  font-family: inherit;
  transition: background-color 0.15s ease;
}

.due-badge:hover {
  background: rgba(196, 154, 108, 0.24);
}

.card-enter-btn {
  width: 0;
  height: 24px;
  margin-left: 0;
  overflow: hidden;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--ink-muted);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  padding: 0;
  opacity: 0;
  pointer-events: none;
  transition: width 0.18s cubic-bezier(0.22, 1, 0.36, 1), margin-left 0.18s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.15s ease, background-color 0.15s ease, color 0.15s ease;
}

.subject-card:hover .card-enter-btn,
.subject-card:focus-within .card-enter-btn {
  width: 24px;
  margin-left: 6px;
  opacity: 1;
  pointer-events: auto;
}

.card-enter-btn:hover {
  background: var(--surface-subtle);
  color: var(--ink-primary);
}

.subject-row-meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11.5px;
  color: var(--ink-muted);
  font-variant-numeric: tabular-nums;
}

.subject-counts {
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.subject-mastery-pct {
  font-weight: 600;
  color: var(--ink-secondary);
  flex-shrink: 0;
}

.subject-row-bar {
  width: 100%;
  height: 3px;
  border-radius: 999px;
  background: var(--review-bar-new-bg);
  overflow: hidden;
  display: flex;
}

.subject-bar-seg {
  height: 100%;
  transition: width 0.3s cubic-bezier(0.16, 1, 0.3, 1);
}

.subject-bar-seg--mastered {
  background: var(--olive-accent);
}

.subject-bar-seg--due {
  background: #C49A6C;
}

/* 左侧筛选空态 */
.hall-filter-empty {
  padding: 28px 16px;
  border-radius: 12px;
  background: var(--surface-card);
  border: 1px solid var(--card-border-subtle);
  text-align: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 8px;
}

.hall-filter-empty-title {
  margin: 0;
  font-size: 13.5px;
  font-weight: 600;
  color: var(--ink-primary);
}

.hall-filter-empty-desc {
  margin: 0;
  font-size: 12px;
  line-height: 1.5;
  color: var(--ink-muted);
}

.hall-reset-filter-btn {
  margin-top: 4px;
  padding: 4px 12px;
  border-radius: 8px;
  border: 1px solid var(--card-border-subtle);
  background: transparent;
  color: var(--accent-text-emphasis);
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  font-family: inherit;
  transition: background-color 0.15s ease;
}

.hall-reset-filter-btn:hover {
  background: var(--color-primary-light);
}

/* ===== 右栏：单科统计详情 ===== */
.hall-detail-column {
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 28px;
  padding: 6px 8px 24px 0;
}

.detail-header {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 18px;
  padding: 0 2px;
  flex-shrink: 0;
}

.detail-header-left {
  position: relative;
  display: flex;
  flex-direction: column;
  flex: 1;
  gap: 6px;
  min-width: 0;
  min-height: 36px;
}

.detail-header-copy {
  display: flex;
  flex-direction: column;
  gap: 6px;
  min-width: 0;
}

.detail-swap-forward-enter-active,
.detail-swap-backward-enter-active {
  transition: opacity 0.22s ease, transform 0.26s cubic-bezier(0.22, 1, 0.36, 1);
}

.detail-swap-forward-leave-active,
.detail-swap-backward-leave-active {
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  pointer-events: none;
  transition: opacity 0.14s ease, transform 0.18s cubic-bezier(0.22, 1, 0.36, 1);
}

.detail-swap-forward-enter-from {
  opacity: 0;
  transform: translateY(10px);
}

.detail-swap-forward-leave-to {
  opacity: 0;
  transform: translateY(-8px);
}

.detail-swap-backward-enter-from {
  opacity: 0;
  transform: translateY(-10px);
}

.detail-swap-backward-leave-to {
  opacity: 0;
  transform: translateY(8px);
}

.detail-title-row {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  min-height: 34px;
}

.detail-subject-icon {
  width: 32px;
  height: 32px;
  border-radius: 9px;
  background: var(--color-primary-light);
  color: var(--accent-text-emphasis);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  flex-shrink: 0;
}

.detail-title {
  margin: 0;
  font-size: calc(24px + var(--ui-font-size-adjustment));
  font-weight: 600;
  color: var(--ink-primary);
  letter-spacing: 0.015em;
  line-height: 1.25;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.detail-desc {
  margin: 0;
  font-size: 13px;
  line-height: 1.5;
  color: var(--ink-secondary);
}

.detail-actions {
  display: inline-flex;
  align-items: center;
  gap: 8px;
  flex-shrink: 0;
}

.concluded-badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 500;
  color: var(--ink-muted);
  background: var(--color-bg-secondary, rgba(17, 17, 15, 0.06));
  white-space: nowrap;
  flex-shrink: 0;
}

.concluded-badge.is-detail {
  padding: 3px 9px;
  font-size: 11.5px;
}

.course-end-pill {
  display: inline-flex;
  align-items: center;
  padding: 2px 8px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 500;
  color: var(--accent-text-emphasis);
  background: var(--color-primary-light);
  white-space: nowrap;
  flex-shrink: 0;
}

.detail-icon-btn {
  width: 34px;
  height: 34px;
  border-radius: 9px;
  border: 1px solid var(--card-border-subtle);
  background: var(--surface-card);
  color: var(--ink-secondary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  padding: 0;
  transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}

.detail-icon-btn:disabled {
  opacity: 0.5;
  cursor: default;
}

.detail-icon-btn.is-concluded {
  border-color: rgba(107, 123, 92, 0.36);
  background: var(--color-primary-light);
  color: var(--accent-text-emphasis);
}

.detail-icon-btn:hover {
  border-color: rgba(107, 123, 92, 0.42);
  color: var(--ink-primary);
}

.detail-icon-btn.is-danger:hover {
  border-color: rgba(209, 67, 67, 0.4);
  background: rgba(209, 67, 67, 0.08);
  color: #D14343;
}

html.dark .detail-icon-btn.is-danger:hover {
  color: #F87171;
  background: rgba(248, 113, 113, 0.14);
}

.detail-enter-btn,
.hall-primary-solid-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 15px;
  border: none;
  border-radius: 9px;
  background: var(--olive-solid-bg);
  color: #FFFFFF;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
  font-family: inherit;
  white-space: nowrap;
  transition: background-color 0.15s ease;
}

.detail-enter-btn:hover,
.hall-primary-solid-btn:hover {
  background: var(--olive-solid-hover);
}

.hall-secondary-btn {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  height: 34px;
  padding: 0 14px;
  border: 1px solid var(--card-border-subtle);
  border-radius: 9px;
  background: var(--surface-card);
  color: var(--ink-primary);
  font-size: 13px;
  font-weight: 500;
  cursor: pointer;
  font-family: inherit;
  transition: border-color 0.15s ease, background-color 0.15s ease;
}

.hall-secondary-btn:hover {
  border-color: rgba(107, 123, 92, 0.42);
  background: var(--surface-subtle);
}

/* 新学科零数据轻引导卡 */
.empty-subject-card {
  background: var(--surface-card);
  border: 1px solid var(--card-border-subtle);
  border-radius: 14px;
  box-shadow: var(--card-shadow-minimal);
  padding: 40px 28px;
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 10px;
  animation: empty-card-fade 0.2s ease both;
}

@keyframes empty-card-fade {
  from {
    opacity: 0;
  }
  to {
    opacity: 1;
  }
}

@media (prefers-reduced-motion: reduce) {
  .subject-card,
  .card-enter-btn,
  .subject-active-indicator.is-animated,
  .detail-swap-forward-enter-active,
  .detail-swap-forward-leave-active,
  .detail-swap-backward-enter-active,
  .detail-swap-backward-leave-active {
    transition: none;
    transform: none;
  }

  .empty-subject-card {
    animation: none;
  }
}

.empty-subject-icon {
  width: 52px;
  height: 52px;
  border-radius: 13px;
  background: var(--color-primary-light);
  color: var(--accent-text-emphasis);
  display: flex;
  align-items: center;
  justify-content: center;
  margin-bottom: 4px;
}

.empty-subject-title {
  margin: 0;
  font-size: 16px;
  font-weight: 600;
  color: var(--ink-primary);
}

.empty-subject-desc {
  margin: 0 0 8px;
  max-width: 420px;
  font-size: 13px;
  line-height: 1.55;
  color: var(--ink-muted);
}

.empty-subject-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  justify-content: center;
  gap: 10px;
}

/* 删除确认弹窗 */
.delete-confirm-body {
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.delete-confirm-lead {
  display: flex;
  align-items: flex-start;
  gap: 14px;
}

.delete-confirm-copy {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}

.delete-confirm-heading {
  margin: 0;
  font-size: 14.5px;
  font-weight: 600;
  color: var(--text-primary, #1C1C1A);
}

html.dark .delete-confirm-heading {
  color: var(--text-primary, #e6dfd8);
}

.delete-confirm-warn {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.5;
  color: var(--text-muted, #7A7A75);
}

.delete-impact-summary {
  display: grid;
  grid-template-columns: repeat(2, 1fr);
  gap: 10px;
  text-align: center;
}

.delete-impact-item {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.delete-impact-label {
  font-size: 11.5px;
  color: var(--text-muted, #7A7A75);
}

.delete-impact-value {
  font-size: 15px;
  font-weight: 600;
  color: var(--text-primary, #1C1C1A);
  font-variant-numeric: tabular-nums;
}

html.dark .delete-impact-value {
  color: var(--text-primary, #e6dfd8);
}

/* ===== Responsive Adaptation ===== */
@media (max-width: 960px) {
  .hall-container {
    overflow-y: auto;
    padding-block: calc(14px - var(--card-padding-reduction));
    padding-inline: calc(16px - var(--card-padding-reduction));
  }

  .hall-split {
    grid-template-columns: 1fr;
    height: auto;
    gap: 20px;
  }

  .hall-list-column {
    max-height: 360px;
  }

  .hall-detail-column {
    overflow: visible;
    padding-right: 0;
  }

  .detail-header {
    flex-direction: column;
    align-items: stretch;
    gap: 12px;
  }

  .detail-actions {
    justify-content: flex-start;
  }
}
</style>
