const projectForm = document.getElementById('projectForm');
const projectNameInput = document.getElementById('projectNameInput');
const setNumberInput = document.getElementById('setNumberInput');
const createBtn = document.getElementById('createBtn');
const statusMessage = document.getElementById('statusMessage');

//const homeView = document.getElementById('homeView');
const partsView = document.getElementById('partsView');
const authStatus = document.getElementById('authStatus');
const signInLink = document.getElementById('signInLink');
const signOutBtn = document.getElementById('signOutBtn');
const adminLink = document.getElementById('adminLink');
const adminView = document.getElementById('adminView');
const adminSummary = document.getElementById('adminSummary');
const adminProjectsList = document.getElementById('adminProjectsList');
const refreshAdminBtn = document.getElementById('refreshAdminBtn');
let csrfToken = null;
const unsavedQuantities = new Set();

window.addEventListener('beforeunload', event => {
  if (unsavedQuantities.size > 0) {
    event.preventDefault();
    event.returnValue = '';
  }
});

function showSignedOut(message = 'Sign in to create and view your projects.') {
   console.log('signout');
  csrfToken = null;
  homeView.hidden = true;
  partsView.hidden = true;
  adminView.hidden = true;
  adminLink.hidden = true;
  adminSummary.textContent = '';
  adminProjectsList.replaceChildren();
  signInLink.hidden = false;
  signOutBtn.hidden = true;
  authStatus.textContent = message;
  document.getElementById('projectsList').replaceChildren();
  document.getElementById('partsList').replaceChildren();
}

async function apiFetch(url, options = {}) {
  const headers = new Headers(options.headers);
  if (!['GET', 'HEAD', 'OPTIONS'].includes((options.method || 'GET').toUpperCase()) && csrfToken) {
    headers.set('X-CSRF-Token', csrfToken);
  }
  const response = await fetch(url, { ...options, headers, credentials: 'same-origin' });
  if (response.status === 401) showSignedOut('Your session ended. Please sign in again.');
  return response;
}

// Fetch and display latest list of projects
async function loadProjects() {
  const projectsList = document.getElementById('projectsList');
  if (!projectsList) return;

  try {
    const response = await apiFetch('/projects');
    const data = await response.json();

    if (!response.ok) {
      projectsList.textContent = `Failed to load projects: ${data.error || response.statusText}`;
      return;
    }

    if (!data.projects || data.projects.length === 0) {
      projectsList.textContent = 'No projects found.';
      return;
    }

    const ul = document.createElement('ul');
    data.projects.forEach(project => {
      const li = document.createElement('li');
      const a = document.createElement('a');
      a.href = `?projectId=${project._id}`;
      a.textContent = `${project.projectName || 'Untitled'} (Set: ${project.setId})`;
      li.appendChild(a);

      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.textContent = 'Delete';
      deleteBtn.setAttribute('aria-label', `Delete ${project.projectName || 'Untitled'} (Set: ${project.setId})`);
      const deleteStatus = document.createElement('span');
      deleteStatus.setAttribute('role', 'status');
      deleteBtn.addEventListener('click', async () => {
        const confirmed = window.confirm(
          `Delete "${project.projectName || 'Untitled'}" (Set: ${project.setId})? All its parts and saved progress will be deleted. This cannot be undone.`
        );
        if (!confirmed) return;

        deleteBtn.disabled = true;
        deleteStatus.textContent = ' Deleting...';
        try {
          const response = await apiFetch(`/projects/${project._id}`, { method: 'DELETE' });
          if (!response.ok) {
            const data = await response.json();
            throw new Error(data.error || data.message || 'Please try again.');
          }
          li.remove();
          if (ul.children.length === 0) projectsList.textContent = 'No projects found.';
        } catch (error) {
          deleteStatus.textContent = ` Could not delete project: ${error.message}`;
        } finally {
          deleteBtn.disabled = false;
        }
      });
      li.append(' ', deleteBtn, deleteStatus);
      ul.appendChild(li);
    });

    projectsList.innerHTML = '';
    projectsList.appendChild(ul);
  } catch (error) {
    projectsList.textContent = `Error loading projects: ${error.message}`;
  }
}

async function loadAdminProjects() {
  adminSummary.textContent = 'Loading dashboard...';
  adminProjectsList.replaceChildren();
  refreshAdminBtn.disabled = true;
  try {
    const response = await apiFetch('/admin/projects');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not load dashboard.');
    // A logout or account change may have hidden the dashboard during the request.
    if (adminView.hidden) return;
    adminSummary.textContent = `Registered users: ${data.userCount} | Projects: ${data.projectCount} (including guest projects)`;
    if (data.projects.length === 0) {
      adminProjectsList.textContent = 'No projects found.';
      return;
    }
    const list = document.createElement('ul');
    for (const project of data.projects) {
      const item = document.createElement('li');
      const link = document.createElement('a');
      link.href = `?admin=1&projectId=${project._id}`;
      link.textContent = `${project.projectName} (Set: ${project.setId})`;
      const owner = project.owner
        ? `${project.owner.displayName}${project.owner.email ? ` (${project.owner.email})` : ''}`
        : (project.userId === '6ac9ce390ab3d9be664c012f' ? 'Shared guest workspace' : 'Unknown account');
      const details = document.createElement('p');
      details.textContent = `Owner: ${owner} | Owner ID: ${project.userId}`;
      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.textContent = 'Delete project';
      deleteBtn.setAttribute('aria-label', `Delete ${project.projectName} owned by ${owner}`);
      const status = document.createElement('span');
      status.setAttribute('role', 'status');
      deleteBtn.addEventListener('click', async () => {
        if (!window.confirm(`Delete "${project.projectName}" (Set: ${project.setId}) owned by ${owner}? All its parts and saved progress will be deleted. This cannot be undone.`)) return;
        deleteBtn.disabled = true;
        status.textContent = ' Deleting...';
        try {
          const response = await apiFetch(`/projects/${project._id}`, { method: 'DELETE' });
          if (!response.ok) {
            const data = await response.json();
            throw new Error(data.error || 'Please try again.');
          }
          await loadAdminProjects();
        } catch (error) {
          status.textContent = ` Could not delete project: ${error.message}`;
        } finally {
          deleteBtn.disabled = false;
        }
      });
      item.append(link, details, deleteBtn, status);
      list.appendChild(item);
    }
    adminProjectsList.appendChild(list);
  } catch (error) {
    adminSummary.textContent = `Could not load dashboard: ${error.message}`;
  } finally {
    refreshAdminBtn.disabled = false;
  }
}

refreshAdminBtn.addEventListener('click', loadAdminProjects);

// Fetch and display parts and set information for a specific project
async function loadProjectInfo(projectId) {
  const partsStatus = document.getElementById('partsStatus');
  const partsList = document.getElementById('partsList');
  const setTitle = document.getElementById('setTitle');
  const setThumbnail = document.getElementById('setThumbnail');
  const setInstructions = document.getElementById('setInstructions')
  const setYear = document.getElementById('setYear')
  const setTheme = document.getElementById('setTheme')
  const setSubtheme = document.getElementById('setSubtheme')
  const setPieces = document.getElementById('setPieces')
  const projectTitle = document.getElementById('projectTitle');
  const overview = document.getElementById('partsOverview');
  const progress = document.getElementById('projectProgress');
  const progressSummary = document.getElementById('progressSummary');
  const hideCompleted = document.getElementById('hideCompleted');
  if (!partsList) return;

  setTitle.textContent = 'Loading project...';
  projectTitle.textContent = '';
  partsStatus.textContent = 'Loading parts...';
  partsList.innerHTML = '';
  overview.hidden = true;
  hideCompleted.onchange = null;

  try {
    const response = await apiFetch(`/projects/${projectId}/part-lots`);
    const projectData = await response.json();

    if (!response.ok) {
      setTitle.textContent = 'Project';
      partsStatus.textContent = `Error: ${projectData.error || 'Failed to load parts.'}`;
      return;
    }

    const socket = io("http://localhost:3000", {
      auth: {
        project: String(projectId)
      }
    });

    socket.on('qtyChanged', (changeData) => {
      const urlParams = new URLSearchParams(window.location.search);
      const projectId = urlParams.get('projectId');
      if (changeData.projectId === projectId) {
        partEntry = document.getElementById(changeData.partId);
        if (projectData.canEdit) {
          partEntry.value = changeData.qty;
        } else {
          partEntry.textContent = String(changeData.qty);
        }
      }
      partEntry.dispatchEvent(new Event('syncQty'));
    });


    const bricksetInstrResponse = await apiFetch(`/sets/instructions/${projectData.project.setId}`)
    const bricksetGeneralResponse = await apiFetch(`/sets/${projectData.project.setId}`)
    let setInstr;
    let setData;
    if (bricksetInstrResponse.ok) {
      setInstr = await bricksetInstrResponse.json();
    } else {
      setInstructions.textContent = 'Failed to load instruction URLs.';
    }
    
    
    if (bricksetGeneralResponse.ok) {
      setData = await bricksetGeneralResponse.json();

    } else {
      setYear.textContent = 'Failed to load set information.';
    }
    

    // Set project title
    projectTitle.textContent = `${projectData.project.projectName}`;

    // Set set title
    setTitle.textContent = setData?.name
      ? `${setData.name} (Set: ${projectData.project.setId})`
      : `Set: ${projectData.project.setId}`;
    if (!projectData.canEdit) projectTitle.textContent += ' — Read-only admin view';
    partsStatus.textContent = setData?.name ? '' : 'Set name could not be loaded.';

    // Set instructions list
    const instructions = Array.isArray(setInstr) ? setInstr : [];

    if (instructions.length === 0) {
      setInstructions.textContent = 'No instructions found.';
    } else if (instructions.length > 1) {
      setInstructions.textContent = `${instructions.length} instruction versions are available:`
    }

    instructions.forEach((entry, index) => {
      setInstructions.appendChild(document.createElement('br'));
      const link = document.createElement('a');
      link.href = entry.URL;
      link.textContent = `Version ${index + 1}`;
      link.target = "_blank";
      link.rel = "noopener noreferrer";

      setInstructions.appendChild(link);
    });

    // Set general set info
    const img = document.createElement('img');
    img.src = setData?.image?.thumbnailURL ?? '';
    setThumbnail.appendChild(img)

    setYear.textContent = `Release year: ${setData?.year ?? 'Unknown'}`;
    setTheme.textContent = `Theme: ${setData?.theme ?? 'Unknown'}`;
    setSubtheme.textContent = `Subtheme: ${setData?.subtheme ?? 'Unknown'}`;
    setPieces.textContent = `Piece count: ${setData?.pieces ?? 'Unknown'}`;

    const parts = projectData.partLots || [];
    function updateProgress() {
      const target = parts.reduce((total, part) => total + part.targetQuantity, 0);
      const collected = parts.reduce((total, part) => total + (part.projectQuantity ?? 0), 0);
      const percent = target > 0 ? Math.floor(collected * 100 / target) : 0;
      progress.max = target || 1;
      progress.value = collected;
      progressSummary.textContent = `${collected} of ${target} pieces collected (${percent}%)`;
    }
    updateProgress();
    overview.hidden = false;
    if (parts.length === 0) {
      partsList.textContent = 'No parts found for this project.';
      return;
    }

    const ul = document.createElement('ul');
    const remainingHeading = document.createElement('h3');
    const remainingMessage = document.createElement('p');
    const completedSection = document.createElement('section');
    const completedHeading = document.createElement('h3');
    const completedList = document.createElement('ul');
    completedSection.append(completedHeading, completedList);
    partsList.append(remainingHeading, remainingMessage, ul, completedSection);
    const refreshRows = [];
    function updateSections() {
      remainingHeading.textContent = `Remaining parts (${ul.children.length})`;
      remainingMessage.hidden = ul.children.length > 0;
      remainingMessage.textContent = hideCompleted.checked
        ? 'All parts complete! Uncheck “Hide completed” to review the parts.'
        : 'All parts complete! You can review them below.';
      completedHeading.textContent = `Completed (${completedList.children.length})`;
      completedSection.hidden = ![...completedList.children].some(row => !row.hidden);
    }
    parts.forEach(part => {
      const li = document.createElement('li');
      let savedQuantity = Number(part.projectQuantity ?? 0);
      const completionLabel = document.createElement('span');
      completionLabel.className = 'completion-label';
      function refreshCompletion() {
        const complete = savedQuantity === part.targetQuantity;
        li.classList.toggle('part-complete', complete);
        completionLabel.hidden = !complete;
        completionLabel.textContent = complete ? `✓ Complete · ${savedQuantity}/${part.targetQuantity}` : '';
        // Keep the row in place while it is being edited, hovered, or awaiting a save.
        if (unsavedQuantities.has(part._id) || li.contains(document.activeElement) || li.matches(':hover')) {
          li.hidden = false;
        } else {
          const list = complete ? completedList : ul;
          if (li.parentElement !== list) list.appendChild(li);
          li.hidden = complete && hideCompleted.checked;
        }
        updateSections();
      }
      refreshRows.push(refreshCompletion);
      li.addEventListener('pointerleave', refreshCompletion);
      li.addEventListener('focusout', () => setTimeout(refreshCompletion, 0));

      // Thumbnail with tooltip showing part name
      const img = document.createElement('img');
      img.src = part.part_img_url || '';
      img.alt = part.partName || 'Part image';
      img.title = part.partName || '';
      img.width = 50;
      img.height = 50;

      // Part Name with tooltip
      const nameSpan = document.createElement('span');
      nameSpan.title = part.partName || '';
      nameSpan.textContent = ` ${part.partName} (${part.colorName}) `;

      // Target quantity
      const targetSpan = document.createElement('span');
      targetSpan.textContent = `Target: ${part.targetQuantity} | Current: `;

      // Current quantity
      const currentQtySpan = document.createElement('span');
      currentQtySpan.textContent = String(part.projectQuantity ?? 0);

      if (!projectData.canEdit) {
        currentQtySpan.id = String(part._id);
        currentQtySpan.addEventListener('syncQty', () => {
          savedQuantity = Number(currentQtySpan.textContent);
          part.projectQuantity = savedQuantity;
          refreshCompletion();
          updateProgress();
        });

        li.append(img, nameSpan, targetSpan, currentQtySpan, completionLabel);
        ul.appendChild(li);
        return;
      }

      // Quantity stepper
      const decBtn = document.createElement('button');
      decBtn.type = 'button';
      decBtn.textContent = '-';

      const qtyInput = document.createElement('input');
      qtyInput.id = String(part._id);
      qtyInput.type = 'number';
      qtyInput.min = '0';
      qtyInput.max = String(part.targetQuantity);
      qtyInput.step = '1';
      qtyInput.setAttribute('aria-label', `Current quantity for ${part.partName} (${part.colorName})`);
      qtyInput.value = part.projectQuantity ?? 0;

      const incBtn = document.createElement('button');
      incBtn.type = 'button';
      incBtn.textContent = '+';

      const saveStatus = document.createElement('span');
      saveStatus.setAttribute('role', 'status');
      const retryBtn = document.createElement('button');
      retryBtn.type = 'button';
      retryBtn.textContent = 'Retry save';
      retryBtn.hidden = true;
      let saving = false;
      let saveFailed = false;
      let saveTimer;

      function validQuantity() {
        const quantity = Number(qtyInput.value);
        return qtyInput.value.trim() !== '' && Number.isSafeInteger(quantity)
          && quantity >= 0 && quantity <= part.targetQuantity;
      }

      function updateButtons() {
        decBtn.disabled = !validQuantity() || Number(qtyInput.value) === 0;
        incBtn.disabled = !validQuantity() || Number(qtyInput.value) === part.targetQuantity;
      }

      async function saveQuantity() {
        clearTimeout(saveTimer);
        if (saving || !validQuantity()) return;
        const quantity = Number(qtyInput.value);
        if (quantity === savedQuantity && !saveFailed) {
          unsavedQuantities.delete(part._id);
          saveStatus.textContent = ' Saved';
          refreshCompletion();
          return;
        }
        saving = true;
        unsavedQuantities.add(part._id);
        retryBtn.hidden = true;
        saveStatus.textContent = ' Saving...';
        try {
          const response = await apiFetch(`/projects/${projectId}/part-lots/${part._id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ projectQuantity: quantity })
          });
          const result = await response.json();
          if (!response.ok) throw new Error(result.error || result.message || 'Please try again.');
          savedQuantity = result.updatedPartLot.projectQuantity;
          part.projectQuantity = savedQuantity;
          updateProgress();
          saveFailed = false;
        } catch (error) {
          // Preserve the user's entry so a failed save can be retried.
          saveFailed = true;
          saveStatus.textContent = ` Not saved: ${error.message}`;
          retryBtn.hidden = false;
        } finally {
          saving = false;
        }
        if (saveFailed) return;
        // Serialize saves per row: a slower response must not overwrite newer input.
        if (validQuantity()) {
          if (Number(qtyInput.value) !== savedQuantity) return saveQuantity();
          unsavedQuantities.delete(part._id);
          saveStatus.textContent = ' Saved';
          refreshCompletion();
        } else {
          saveStatus.textContent = ` Not saved: enter a whole number from 0 to ${part.targetQuantity}.`;
        }
      }

      function quantityChanged(immediate = false) {
        clearTimeout(saveTimer);
        unsavedQuantities.add(part._id);
        updateButtons();
        retryBtn.hidden = true;
        if (!validQuantity()) {
          saveStatus.textContent = ` Not saved: enter a whole number from 0 to ${part.targetQuantity}.`;
          return;
        }
        saveStatus.textContent = ' Saving...';
        if (immediate) saveQuantity();
        else saveTimer = setTimeout(saveQuantity, 400);
      }

      decBtn.addEventListener('click', () => {
        qtyInput.value = Number(qtyInput.value) - 1;
        quantityChanged(true);
      });
      incBtn.addEventListener('click', () => {
        qtyInput.value = Number(qtyInput.value) + 1;
        quantityChanged(true);
      });
      qtyInput.addEventListener('input', () => quantityChanged());
      qtyInput.addEventListener('change', () => quantityChanged(true));
      qtyInput.addEventListener('keydown', event => {
        if (event.key === 'Enter') {
          event.preventDefault();
          quantityChanged(true);
        }
      });
      qtyInput.addEventListener('syncQty', () => {
        savedQuantity = Number(qtyInput.value);
        part.projectQuantity = savedQuantity;
        refreshCompletion();
        updateProgress();
      });
      retryBtn.addEventListener('click', saveQuantity);
      updateButtons();

      li.appendChild(img);
      li.appendChild(nameSpan);
      li.appendChild(targetSpan);
      li.appendChild(decBtn);
      li.appendChild(qtyInput);
      li.appendChild(incBtn);
      li.appendChild(saveStatus);
      li.appendChild(retryBtn);
      li.appendChild(completionLabel);

      ul.appendChild(li);
    });

    hideCompleted.onchange = () => refreshRows.forEach(refresh => refresh());
    refreshRows.forEach(refresh => refresh());
  } catch (error) {
    setTitle.textContent = 'Project';
    partsStatus.textContent = `Error loading parts: ${error.message}`;
  }
}

// Load the personal or development guest workspace selected by the server.
async function initializeAuth() {
  const urlParams = new URLSearchParams(window.location.search);
  try {
    const response = await fetch('/auth/me', { cache: 'no-store' });
    if (response.status === 401) {
      showSignedOut(urlParams.has('authError')
        ? 'Google sign-in was cancelled or failed. Please try again.'
        : undefined);
      return;
    }
    if (!response.ok) throw new Error('Unable to check sign-in. Reload the page to try again.');
    const data = await response.json();
    csrfToken = data.csrfToken;
    authStatus.textContent = data.isGuest
      ? (data.googleSignInAvailable
        ? 'Using shared guest projects. Sign in to use your personal projects.'
        : 'Using shared guest projects.')
      : `Signed in as ${data.user.displayName || data.user.email} (${data.user.role === 'admin' ? 'Admin' : 'User'})`;
    if (data.isGuest && urlParams.has('authError')) {
      authStatus.textContent += ' Google sign-in failed or was cancelled; you can try again.';
    }
    signInLink.hidden = !data.isGuest || !data.googleSignInAvailable;
    signOutBtn.hidden = data.isGuest;
    const isAdmin = !data.isGuest && data.user.role === 'admin';
    adminLink.hidden = !isAdmin;
    const projectId = urlParams.get('projectId');
    const adminPage = isAdmin && urlParams.get('admin') === '1';
    adminView.hidden = !adminPage || Boolean(projectId);
    adminSummary.textContent = '';
    adminProjectsList.replaceChildren();
    console.log('project ID',projectId);
    //homeView.hidden = Boolean(projectId) || adminPage;
    partsView.hidden = !projectId;
    const backLink = document.getElementById('projectsBackLink');
    backLink.href = adminPage ? '?admin=1' : '/';
    backLink.textContent = adminPage ? 'Back to admin dashboard' : 'Back to Projects';
    if (projectId) await loadProjectInfo(projectId);
    else if (adminPage) await loadAdminProjects();
    else await loadProjects();
  } catch (error) {
    showSignedOut(error.message);
  }
}

signOutBtn.addEventListener('click', async () => {
  if (unsavedQuantities.size > 0) {
    authStatus.textContent = 'Wait for quantities to save, or retry failed saves, before signing out.';
    return;
  }
  signOutBtn.disabled = true;
  try {
    const response = await apiFetch('/auth/logout', { method: 'POST' });
    if (!response.ok && response.status !== 401) throw new Error('Sign-out failed. Please try again.');
    window.location.assign('/');
  } catch (error) {
    authStatus.textContent = error.message;
  } finally {
    signOutBtn.disabled = false;
  }
});

initializeAuth();
window.addEventListener('pageshow', event => {
  if (event.persisted) initializeAuth();
});

if (projectForm) {
  projectForm.addEventListener('submit', async (event) => {
    event.preventDefault();

    const projectName = projectNameInput ? projectNameInput.value.trim() : '';
    let setNumber = setNumberInput.value.trim();
    if (!setNumber) {
      statusMessage.textContent = 'Please enter a set number.';
      return;
    }

    // Append -1 if not already present
    if (!setNumber.endsWith('-1')) {
      setNumber = `${setNumber}-1`;
    }

    createBtn.disabled = true;
    statusMessage.textContent = `Fetching data from Rebrickable and creating project for set ${setNumber}...`;

    try {
      const payload = { setNumber };
      if (projectName) {
        payload.projectName = projectName;
      }

      const response = await apiFetch('/projects/', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      });

      const data = await response.json();

      if (!response.ok) {
        statusMessage.textContent = `Error: ${data.error || 'Failed to create project.'}`;
      } else {
        statusMessage.textContent = `Success! Project: ${data.project.projectName} (Set: ${data.project.setId}). Project ID: ${data.project._id}`;
        setNumberInput.value = '';
        if (projectNameInput) projectNameInput.value = '';
        // Refresh project list after clicking Submit
        await loadProjects();
      }
    } catch (error) {
      statusMessage.textContent = `Network or client error: ${error.message}`;
    } finally {
      createBtn.disabled = false;
    }
  });
}


