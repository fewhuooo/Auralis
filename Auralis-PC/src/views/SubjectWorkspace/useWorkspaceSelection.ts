import { nextTick, ref, type Ref } from 'vue'

interface UseWorkspaceSelectionOptions {
  previewPaneWrapperRef: Ref<HTMLElement | null>
  getChatScrollEl: () => HTMLElement | null
  getChatInputEl: () => HTMLTextAreaElement | null
  quotedSelection: Ref<string>
  showKnowledgeEditor: Ref<boolean>
}

export function useWorkspaceSelection(options: UseWorkspaceSelectionOptions) {
  const selectedText = ref('')
  const selectionScope = ref<'preview' | 'chat' | null>(null)
  const selectionPosition = ref<{ top: number; left: number; showBelow: boolean } | null>(null)

  const updateSelectionPosition = (scope: 'preview' | 'chat') => {
    nextTick(() => {
      const selection = typeof window !== 'undefined' ? window.getSelection() : null
      if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
        if (!options.showKnowledgeEditor.value) {
          selectedText.value = ''
          selectionScope.value = null
          selectionPosition.value = null
        }
        return
      }
      const text = selection.toString().trim().slice(0, 4000)
      if (!text) {
        if (!options.showKnowledgeEditor.value) {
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
      const wrapper = scope === 'chat' ? options.getChatScrollEl() : options.previewPaneWrapperRef.value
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
    options.quotedSelection.value = [options.quotedSelection.value, selectedText.value].filter(Boolean).join('\n\n').slice(0, 4000)
    clearSelection()
    nextTick(() => {
      options.getChatInputEl()?.focus()
    })
  }

  const saveSelection = () => {
    selectionPosition.value = null
    options.showKnowledgeEditor.value = true
  }

  const handleDocSelectionChange = () => {
    const selection = typeof window !== 'undefined' ? window.getSelection() : null
    if (!selection || selection.rangeCount === 0 || selection.isCollapsed) {
      if (!options.showKnowledgeEditor.value) {
        selectedText.value = ''
        selectionScope.value = null
        selectionPosition.value = null
      }
    }
  }

  return {
    selectedText,
    selectionScope,
    selectionPosition,
    updateSelectionPosition,
    handleTextSelected,
    clearSelection,
    addSelectionToChat,
    saveSelection,
    handleDocSelectionChange,
  }
}
