const providerLabel = (id) => (id === 'claude' ? 'Claude Code' : 'Codex')

function setupPreferences() {
  const dialog = $('settings')
  const form = $('form')
  const provider = $('provider')
  const model = $('model')
  const effort = $('effort')
  const fast = $('fast')
  const controls = form.querySelectorAll('[data-setting]')
  let profiles,
    catalogs,
    request = 0

  function options(select, choices, value, unavailable) {
    select.replaceChildren(
      ...choices.map(([id, name]) => {
        const option = document.createElement('wa-option')
        option.value = id
        option.disabled = unavailable === id
        option.textContent = name
        return option
      }),
    )
    select.value = value
  }

  function showModel(item) {
    const profile = profiles[provider.value]
    if (item.id !== profile.model) {
      profile.model = item.id
      profile.effort = ''
      profile.fast = false
    }
    const levels = item.efforts
    if (!levels.includes(profile.effort)) profile.effort = ''
    const label = (id) => ({ xhigh: 'Extra high' })[id] || id[0].toUpperCase() + id.slice(1)
    const fallback = item.defaultEffort ? 'Default · ' + label(item.defaultEffort) : 'CLI default'
    options(
      effort,
      [['default', fallback], ...levels.map((level) => [level, label(level)])],
      profile.effort || 'default',
    )
    effort.disabled = !levels.length
    fast.disabled = !item.fast
    profile.fast = item.fast && profile.fast
    fast.checked = profile.fast
    $('speedHint').textContent = item.fast
      ? 'Faster responses can use more of your allowance or incur extra charges.'
      : 'This model does not offer Fast mode.'
  }

  async function load(refresh = false) {
    const id = provider.value
    const token = ++request
    const profile = profiles[id]
    $('settingsError').textContent = ''
    $('privacyHint').textContent =
      'AI notes send the transcript, title, context and personal notes to ' +
      providerLabel(id) +
      '. Audio stays on your Mac.'
    $('catalogStatus').textContent = 'Reading models from ' + providerLabel(id) + '…'
    $('refresh').disabled = model.disabled = effort.disabled = fast.disabled = true
    $('save').disabled = id !== state.settings.provider
    options(model, [[profile.model, profile.model]], profile.model)
    options(effort, [['default', 'CLI default']], 'default')
    fast.checked = profile.fast
    $('speedHint').textContent = ''
    try {
      const rows = (!refresh && catalogs[id]) || (await api.act('models', id))
      if (token !== request) return
      catalogs[id] = rows
      const item = rows.find((row) => row.id === profile.model)
      const choices = rows.map((row) => [row.id, row.name])
      if (!item) choices.unshift([profile.model, profile.model + ' · unavailable'])
      options(model, choices, profile.model, item ? null : profile.model)
      model.disabled = false
      if (item) showModel(item)
      $('save').disabled = !item && id !== state.settings.provider
      $('catalogStatus').textContent = item
        ? rows.length + ' models from ' + providerLabel(id)
        : 'Saved model unavailable. Choose a different model.'
    } catch (error) {
      if (token !== request) return
      delete catalogs[id]
      $('catalogStatus').textContent = error.message.split('Error: ').pop()
    } finally {
      if (token === request) $('refresh').disabled = false
    }
  }

  provider.onchange = () => load()
  $('refresh').onclick = () => load(true)
  model.onchange = () => {
    const rows = catalogs[provider.value]
    const item = rows?.find((row) => row.id === model.value)
    if (!item) return
    showModel(item)
    $('save').disabled = false
    $('catalogStatus').textContent = rows.length + ' models from ' + providerLabel(provider.value)
  }
  effort.onchange = () => {
    profiles[provider.value].effort = effort.value === 'default' ? '' : effort.value
  }
  fast.onchange = () => {
    profiles[provider.value].fast = fast.checked
  }
  dialog.onclose = () => {
    ++request
  }

  function section(ai) {
    dialog.scrollTop = 0
    $('aiSettings').hidden = !ai
    $('captureSettings').hidden = ai
    $('aiTab').setAttribute('aria-pressed', String(ai))
    $('captureTab').setAttribute('aria-pressed', String(!ai))
  }
  $('aiTab').onclick = () => section(true)
  $('captureTab').onclick = () => section(false)

  form.onsubmit = async (event) => {
    event.preventDefault()
    if ($('save').disabled) return
    const values = { provider: provider.value, ...profiles.codex, claude: profiles.claude }
    for (const field of controls) {
      values[field.dataset.setting] = field.localName === 'wa-switch' ? field.checked : field.value
    }
    try {
      await api.act('settings', values)
      dialog.close()
    } catch (error) {
      $('settingsError').textContent = error.message.split('Error: ').pop()
    }
  }

  return function preferences(capture = false) {
    const s = state.settings
    catalogs = {}
    profiles = { codex: { model: s.model, effort: s.effort, fast: s.fast }, claude: { ...s.claude } }
    provider.value = s.provider
    for (const field of controls) {
      const value = s[field.dataset.setting]
      if (field.localName === 'wa-switch') field.checked = value
      else field.value = value
    }
    $('login').disabled = !s.packaged
    section(!capture)
    dialog.showModal()
    load()
  }
}
