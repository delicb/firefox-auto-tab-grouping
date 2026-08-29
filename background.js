// Background script for Auto Tab Grouper

// Global state management
let groupDefinitions = new Map(); // groupId -> {name, color}
let patternRules = new Map(); // pattern -> {groupId, type} (type: 'simple' or 'regex')
let activeGroups = new Map(); // windowId -> Map(groupId -> tabGroupId)
let isEnabled = true;
let ignorePinnedTabs = true; // Default: don't group pinned tabs
let tabPlacement = 'last'; // Default: place new tabs at the end of the group ('first' or 'last')
let initialized = false;
let autogroupcreate = true; // Default: auto create groups

// TOP-LEVEL EVENT LISTENERS (Required by Firefox)
// These must be registered synchronously at the top level

browser.tabs.onCreated.addListener((tab) => {
  if (!initialized) return;
  if (isEnabled) {
    console.log('Tab created:', tab.url, 'in window:', tab.windowId);
    handleTabChange(tab);
  }
});

browser.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (!initialized) return;
  if (isEnabled && changeInfo.url) {
    console.log('Tab URL updated:', tab.url);
    handleTabChange(tab);
  }
});

browser.tabs.onRemoved.addListener((tabId, changeInfo, tab) => {
    // no group id.. so cannot update count on just the changing group :/
    //console.log("remove-"+changeInfo)
    //console.log(changeInfo)
  if (!initialized) return;
  if (isEnabled && changeInfo.url) {
    //console.log('Tab URL removed:', tab.url);
    
  }
});

browser.tabs.onActivated.addListener((activeInfo) => {
  if (!initialized) return;
  if (isEnabled) {
    browser.tabs.get(activeInfo.tabId).then(tab => {
      console.log('Tab activated:', tab.url);
      handleTabChange(tab);
    }).catch(error => {
      console.error('Error getting activated tab:', error);
    });
  }
});

browser.tabGroups.onRemoved.addListener((group) => {
  if (!initialized) return;
  console.log('Group removed:', group.id, group);
  
  // Remove group from tracking across all windows
  for (const [windowId, windowGroups] of activeGroups.entries()) {
    for (const [groupId, tabGroupId] of windowGroups.entries()) {
      if (tabGroupId === group.id) {
        windowGroups.delete(groupId);
        console.log(`Removed group from window ${windowId} tracking:`, groupId);
        
        // Clean up empty window entries
          if (windowGroups.size === 0) {
          activeGroups.delete(windowId);
        }
        return; // Found and removed, exit
      }
    }
  }
});

// Add window event listeners
browser.windows.onRemoved.addListener((windowId) => {
  if (!initialized) return;
  console.log('Window removed:', windowId);
  
  // Clean up tracking for this window
  activeGroups.delete(windowId);
  console.log('Cleaned up group tracking for window:', windowId);
});

browser.runtime.onStartup.addListener(() => {
  console.log('Runtime startup detected, reinitializing...');
  initializeExtension();
});

browser.runtime.onInstalled.addListener((details) => {
  console.log('Extension installed/updated:', details.reason);
  initializeExtension();
});

browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
  return handleMessage(message, sender, sendResponse);
});

// UTILITY FUNCTIONS

function getWindowGroups(windowId) {
  if (!activeGroups.has(windowId)) {
    activeGroups.set(windowId, new Map());
  }
  return activeGroups.get(windowId);
}

function debugLogActiveGroups() {
  console.log('=== Active Groups Debug ===');
  for (const [windowId, windowGroups] of activeGroups.entries()) {
    console.log(`Window ${windowId}:`);
    for (const [groupId, tabGroupId] of windowGroups.entries()) {
      const groupDef = groupDefinitions.get(groupId);
      console.log(`  - Group "${groupDef ? groupDef.name : 'Unknown'}" (${groupId}) -> TabGroup ${tabGroupId}`);
    }
  }
  console.log('=== End Debug ===');
}

function extractHostname(url) {
  try {
    const urlObj = new URL(url);
    return urlObj.hostname.replace(/^www\./, ''); // Remove www prefix
  } catch (e) {
    return null; // Invalid URL
  }
}

function extractUrlPattern(url) {
  try {
    const urlObj = new URL(url);
    const hostname = urlObj.hostname.replace(/^www\./, ''); // Remove www prefix
    const pathname = urlObj.pathname;
    
    // Return hostname + pathname, but remove trailing slash for consistency
    return hostname + (pathname === '/' ? '' : pathname.replace(/\/$/, ''));
  } catch (e) {
    return null; // Invalid URL
  }
}

function matchesPattern(url, pattern, patternType = 'simple') {
  if (!url) return false;
  //console.log('Matching URL:', url, 'against pattern:', pattern, 'of type:', patternType);
  if (patternType === 'regex') {
    try {
      // Create regex from pattern string
      const regex = new RegExp(pattern, 'i'); // Case insensitive
      return regex.test(url);
    } catch (error) {
      console.warn('Invalid regex pattern:', pattern, error);
      return false;
    }
  }
  
  // Simple pattern matching (existing logic)
  const urlPattern = extractUrlPattern(url);
  if (!urlPattern) return false;
  
  // If pattern is just hostname (no slash), match hostname exactly
  if (!pattern.includes('/')) {
    const hostname = extractHostname(url);
      //console.log("hostname === pattern", hostname, pattern)
    return hostname === pattern;
  }
  
  // If pattern includes path, check if URL pattern starts with the pattern
    console.log("urlPattern.startsWith(pattern)", urlPattern, pattern)
  return urlPattern.startsWith(pattern);
}

async function loadConfig() {
  try {
    const result = await browser.storage.local.get(['groupDefinitions', 'patternRules', 'isEnabled', 'ignorePinnedTabs', 'tabPlacement', 'autogroupcreate']);
    console.log(result)
    if (result.groupDefinitions) {
      groupDefinitions = new Map(Object.entries(result.groupDefinitions));
    }
    
    if (result.patternRules) {
      const rulesEntries = Object.entries(result.patternRules);
      patternRules = new Map();
      
      // Handle both old format (pattern -> groupId) and new format (pattern -> {groupId, type})
      for (const [pattern, value] of rulesEntries) {
        if (typeof value === 'string') {
          // Old format: pattern -> groupId
          patternRules.set(pattern, { groupId: value, type: 'simple' });
        } else if (value && typeof value === 'object') {
          // New format: pattern -> {groupId, type}
          patternRules.set(pattern, {
            groupId: value.groupId,
            type: value.type || 'simple'
          });
        }
      }
    }
    
    if (result.isEnabled !== undefined) {
      isEnabled = result.isEnabled;
    }
    
    if (result.ignorePinnedTabs !== undefined) {
      ignorePinnedTabs = result.ignorePinnedTabs;
    }

      if (result.autogroupcreate !== undefined) {
          autogroupcreate = result.autogroupcreate;
      }
    
    if (result.tabPlacement !== undefined) {
      tabPlacement = result.tabPlacement;
    }
    
    console.log('Configuration loaded:', {
      groupCount: groupDefinitions.size,
      ruleCount: patternRules.size,
      isEnabled,
      ignorePinnedTabs,
        tabPlacement,
        autogroupcreate
    });
  } catch (error) {
    console.error('Error loading config:', error);
  }
}

async function saveConfig() {
  try {
    const groupDefinitionsObj = Object.fromEntries(groupDefinitions);
    const patternRulesObj = Object.fromEntries(patternRules);
    
    await browser.storage.local.set({
      groupDefinitions: groupDefinitionsObj,
      patternRules: patternRulesObj,
      isEnabled: isEnabled,
      ignorePinnedTabs: ignorePinnedTabs,
      tabPlacement: tabPlacement,
        autogroupcreate: autogroupcreate
    });
    console.log('Configuration saved');
  } catch (error) {
    console.error('Error saving config:', error);
  }
}

async function scanExistingGroups() {
  try {
    console.log('Scanning for existing tab groups...');
    const existingGroups = await browser.tabGroups.query({});
    activeGroups.clear();

    for (const group of existingGroups) {
      const groupTitle = group.title.split('(')[0].trim();
      if (!groupTitle) continue;

      // 1. Find eksisterende groupId ELLER opret ny regel om morgenen
      let groupId = [...groupDefinitions.entries()].find(([_, def]) => def.name === groupTitle)?.[0];

      if (!groupId) {
        groupId = `group_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
        groupDefinitions.set(groupId, { name: groupTitle, color: group.color || 'blue' });
        patternRules.set(groupTitle, { groupId: groupId, type: 'simple' });
        console.log(`Adopterede eksisterende browser-gruppe: "${groupTitle}" (${groupId})`);
      }

      // 2. Knyt gruppen til vinduet og opdater eventuelt farven
      const groupTabs = await browser.tabs.query({ groupId: group.id });
      if (groupTabs.length > 0) {
        const windowId = groupTabs[0].windowId;
        const windowGroupMap = getWindowGroups(windowId);
        windowGroupMap.set(groupId, group.id);

        const groupDef = groupDefinitions.get(groupId);
        if (groupDef) {
          try {
            await browser.tabGroups.update(group.id, { color: groupDef.color });
          } catch (error) {
            console.warn(`Kunne ikke opdatere farve for "${groupTitle}":`, error);
          }
        }
      }
    }

    await saveConfig();
    debugLogActiveGroups();
  } catch (error) {
    console.error('Error scanning existing groups:', error);
  }
}


//-- auto tab grouping logic --//
const colourlist = [
    "blue",
    "red",
    "yellow",
    "green",
    "pink",
    "purple",
    "cyan",
    "orange"
];
async function autoCreateGroupsAndRules(tab) {
    try {
        // Generate unique group ID
        const groupId = `group_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;

        var groupName = extractHostname(tab.url);
        if (groupName === null || groupName.length === 0) {
            // did not work for some reason..
            return;
        }

        // Generate pattern from URL
        //var pattern = extractUrlPattern(tab.url);
        var pattern = groupName;

        // Choose a color
        var colourIndex = Math.floor(Math.random() * 8);
        var selectedColor = colourlist[colourIndex];
        await addGroupDefinition(groupId, groupName, selectedColor);
        await addPatternRule(pattern, groupId, 'simple');

    } catch (error) {
        console.error('autoGroupTab failed with:', error);
    }
}
//--

// CORE FUNCTIONALITY

function getPattern(tab) {
    console.log("getPattern")
    let matchingPattern = null;
    let groupId = null;
    for (const [pattern, ruleData] of patternRules.entries()) {
        if (matchesPattern(tab.url, pattern, ruleData.type)) {
            matchingPattern = pattern;
            groupId = ruleData.groupId;
            break;
        }
    }
    if (groupId) {
        return { matchingPattern, groupId };
    }
    return null;
}

async function handleTabChange(tab) {
  if (!tab.url || tab.url.startsWith('about:') || tab.url.startsWith('moz-extension:')) {
    return;
  }

  // Skip pinned tabs if the option is enabled
  if (ignorePinnedTabs && tab.pinned) {
    console.log('Skipping pinned tab:', tab.url);
    return;
  }

  // Check if we have a pattern rule for this URL
  let matchingPattern = null;
  let groupId = null;
  
  // Check all patterns to find a match
  //for (const [pattern, ruleData] of patternRules.entries()) {
  //  if (matchesPattern(tab.url, pattern, ruleData.type)) {
  //    matchingPattern = pattern;
  //    groupId = ruleData.groupId;
  //    break;
  //  }
    //}
    var result = getPattern(tab);
    groupId = result ? result.groupId : null;
    matchingPattern = result ? result.matchingPattern : null;
  
  if (!groupId) {
      console.log("!groupId")
    // No pattern rule found - ungroup the tab if it's in a group
      if (tab.groupId !== -1) {
          try {
              console.log("Ungroup - handleTabChange")
              await browser.tabs.ungroup([tab.id]);
          } catch (error) {
              console.error('Error ungrouping tab:', error);
          }
      }

      if (autogroupcreate) {
          if (!initialized) {
              return;
          }
          //console.log('Skipping pinned tab:', tab.url);
          console.log('Create group for url: ', tab.url);
          await autoCreateGroupsAndRules(tab);
          result = getPattern(tab);
          groupId = result ? result.groupId : null;
          matchingPattern = result ? result.matchingPattern : null;
          if (!groupId) {
              return;
          }
      } else {
          return;
      }
  }

  // Get the group definition
  const groupDef = groupDefinitions.get(groupId);
  if (!groupDef) {
    console.warn(`No group definition found for groupId: ${groupId}`);
    return;
  }

  try {
    // Check if tab is already in the correct group
    if (tab.groupId !== -1) {
      const currentGroup = await browser.tabGroups.get(tab.groupId);
      if (currentGroup.title.split('(')[0].trim() === groupDef.name) {
          var cnt = await getTabgroupTabsCount(tab.groupId);
          // update tab count
          await browser.tabGroups.update(tab.groupId, {
            title: groupDef.name + " ("+cnt+")"
          });
        return; // Already in correct group
      }
    }

    // Get window-specific groups
    const windowGroups = getWindowGroups(tab.windowId);
    
    // Find or create group for this definition in this specific window
    let targetTabGroupId = windowGroups.get(groupId);
    
    if (!targetTabGroupId) {
      // Check if a group with this name exists in this window but we're not tracking it
      try {
        const existingGroups = await browser.tabGroups.query({ windowId: tab.windowId });
          console.log("existingGroups: ", existingGroups, groupDef.name)
          console.log("existingGroup #1", existingGroups.find(group => group.title.startsWith("chat")))
          console.log("existingGroup #2", existingGroups.find(group => group.title.split('(')[0].trim() === "chat.salainne.com"))
        const matchingGroup = existingGroups.find(group => group.title.split('(')[0].trim() === groupDef.name);
        
        if (matchingGroup) {
          // Found existing group in this window, start tracking it
          targetTabGroupId = matchingGroup.id;
          windowGroups.set(groupId, targetTabGroupId);
          console.log(`Found and started tracking existing group "${groupDef.name}" (ID: ${targetTabGroupId}) in window ${tab.windowId}`);
          
          // Update color to match our definition
          try {
            await browser.tabGroups.update(targetTabGroupId, {
              color: groupDef.color,
                //title: "test"
            });
          } catch (error) {
            console.warn(`Could not update color for existing group "${groupDef.name}":`, error);
          }
        }
      } catch (error) {
        console.warn('Error checking for existing groups:', error);
      }
    }
    
    if (!targetTabGroupId) {
      // Create new group by grouping the tab with createProperties
      targetTabGroupId = await browser.tabs.group({
        tabIds: [tab.id],
        createProperties: {}
      });
      
      // Update the group with title and color
      var cnt = await getTabgroupTabsCount(targetTabGroupId);
      await browser.tabGroups.update(targetTabGroupId, {
        title: groupDef.name + " ("+cnt+")",
        color: groupDef.color
      });
      
      windowGroups.set(groupId, targetTabGroupId);
      console.log(`Created new group "${groupDef.name}" (ID: ${targetTabGroupId}) in window ${tab.windowId} for pattern: ${matchingPattern}`);
      debugLogActiveGroups();
    } else {
      // Move tab to the existing group in the same window
      await browser.tabs.group({
        tabIds: [tab.id],
        groupId: targetTabGroupId
      });
      
      // Position the tab within the group based on tabPlacement setting
      await positionTabInGroup(tab.id, targetTabGroupId);
      
      var cnt = await getTabgroupTabsCount(targetTabGroupId);
      // update tab count
      await browser.tabGroups.update(targetTabGroupId, {
        title: groupDef.name + " ("+cnt+")"
      });
       
      console.log(`Moved tab to existing group "${groupDef.name}" in window ${tab.windowId} for pattern: ${matchingPattern}`);
    }
  } catch (error) {
    console.error('Error grouping tab:', error);
  }
}

async function getTabgroupTabsCount(groupId){
    const tabs = await browser.tabs.query({groupId: groupId});
    return tabs.length;
}

async function positionTabInGroup(tabId, groupId) {
  try {
    if (tabPlacement === 'first') {
      // Get all tabs in the group
      const groupTabs = await browser.tabs.query({ groupId: groupId });
      
      if (groupTabs.length > 1) {
        // Find the current tab and the first tab in the group
        const currentTab = groupTabs.find(t => t.id === tabId);
        const firstTab = groupTabs.reduce((min, tab) => tab.index < min.index ? tab : min);
        
        if (currentTab && firstTab && currentTab.id !== firstTab.id) {
          // Move the tab to the position of the first tab
          await browser.tabs.move(tabId, { index: firstTab.index });
          console.log(`Moved tab ${tabId} to first position in group ${groupId}`);
        }
      }
    }
    // For 'last' placement, no action needed as tabs are added at the end by default
  } catch (error) {
    console.warn('Error positioning tab in group:', error);
  }
}

async function groupExistingTabs() {
  try {
    const tabs = await browser.tabs.query({});
    for (const tab of tabs) {
      await handleTabChange(tab);
    }
  } catch (error) {
    console.error('Error grouping existing tabs:', error);
  }
}

async function toggleEnabled() {
  isEnabled = !isEnabled;
  await saveConfig();
  
  if (isEnabled) {
    await groupExistingTabs();
  }
  return isEnabled;
}

async function toggleIgnorePinnedTabs() {
  ignorePinnedTabs = !ignorePinnedTabs;
  await saveConfig();
  
  if (isEnabled) {
    await groupExistingTabs();
  }
  return ignorePinnedTabs;
}


async function toggleautogroupcreate() {
    autogroupcreate = !autogroupcreate;
    await saveConfig();

    return autogroupcreate;
}


async function setTabPlacement(placement) {
  if (placement !== 'first' && placement !== 'last') {
    throw new Error('Invalid tab placement. Must be "first" or "last"');
  }
  
  tabPlacement = placement;
  await saveConfig();
  return tabPlacement;
}

async function ungroupAllTabs() {
  try {
    const tabs = await browser.tabs.query({});
    const groupedTabs = tabs.filter(tab => tab.groupId !== -1);
    
    if (groupedTabs.length > 0) {
        console.log("Ungroup - ungroupAllTabs")
      await browser.tabs.ungroup(groupedTabs.map(tab => tab.id));
    }
    
    // Clear our group tracking for all windows
    activeGroups.clear();
  } catch (error) {
    console.error('Error ungrouping tabs:', error);
  }
}

// GROUP DEFINITION MANAGEMENT

async function addGroupDefinition(groupId, name, color) {
  groupDefinitions.set(groupId, { name, color });
  await saveConfig();
}

async function removeGroupDefinition(groupId) {
  // First remove any pattern rules that reference this group
  const rulesToRemove = [];
  for (const [pattern, ruleData] of patternRules.entries()) {
    if (ruleData.groupId === groupId) {
      rulesToRemove.push(pattern);
    }
  }
  
  for (const pattern of rulesToRemove) {
    patternRules.delete(pattern);
  }
  
  // Get the group name before removing it
  const groupDef = groupDefinitions.get(groupId);
  const groupName = groupDef ? groupDef.name : null;
  
  // Remove the group definition
  groupDefinitions.delete(groupId);
  
  // Remove from active groups across all windows
  for (const [windowId, windowGroups] of activeGroups.entries()) {
    windowGroups.delete(groupId);
    if (windowGroups.size === 0) {
      activeGroups.delete(windowId);
    }
  }
  
  await saveConfig();
  
  if (isEnabled && groupName) {
    // Ungroup tabs that were using this group
    const tabs = await browser.tabs.query({});
    for (const tab of tabs) {
      if (tab.groupId !== -1) {
        try {
          const group = await browser.tabGroups.get(tab.groupId);
          if (group.title === groupName) {
              console.log("Ungroup - removeGroupDefinition")
            await browser.tabs.ungroup([tab.id]);
          }
        } catch (error) {
          // Group might have been deleted already
        }
      }
    }
  }
}

async function updateGroupDefinition(groupId, name, color) {
  const existing = groupDefinitions.get(groupId);
  if (!existing) {
    throw new Error('Group definition not found');
  }
  
  groupDefinitions.set(groupId, { name, color });
  await saveConfig();
  
  // Update any active browser tab groups across all windows
  for (const [windowId, windowGroups] of activeGroups.entries()) {
    const tabGroupId = windowGroups.get(groupId);
    if (tabGroupId) {
      try {
        await browser.tabGroups.update(tabGroupId, {
          title: name,
          color: color
        });
      } catch (error) {
        console.warn(`Could not update browser tab group in window ${windowId}:`, error);
      }
    }
  }
}

function getGroupDefinitions() {
  return Array.from(groupDefinitions.entries()).map(([groupId, def]) => ({
    groupId,
    name: def.name,
    color: def.color
  }));
}

// PATTERN RULE MANAGEMENT

async function addPatternRule(pattern, groupId, type = 'simple') {
  // Verify the group exists
  if (!groupDefinitions.has(groupId)) {
    throw new Error('Group definition not found');
  }
  
  // Validate regex pattern if type is regex
  if (type === 'regex') {
    try {
      new RegExp(pattern);
    } catch (error) {
      throw new Error('Invalid regex pattern: ' + error.message);
    }
  }
  
  patternRules.set(pattern, { groupId, type });
  await saveConfig();
  
  if (isEnabled) {
    await groupExistingTabs();
  }
}

async function removePatternRule(pattern) {
  const ruleData = patternRules.get(pattern);
  patternRules.delete(pattern);
  await saveConfig();
  
  if (isEnabled && ruleData) {
      console.log("removePatternRule")
    // Ungroup tabs that no longer have a rule
    const tabs = await browser.tabs.query({});
    for (const tab of tabs) {
      if (matchesPattern(tab.url, pattern, ruleData.type) && tab.groupId !== -1) {
          console.log("Ungroup - removePatternRule")
        await browser.tabs.ungroup([tab.id]);
      }
    }
  }
}

async function updatePatternRule(oldPattern, newPattern, groupId, type = 'simple') {
  // Verify the group exists
  if (!groupDefinitions.has(groupId)) {
    throw new Error('Group definition not found');
  }
  
  // Validate regex pattern if type is regex
  if (type === 'regex') {
    try {
      new RegExp(newPattern);
    } catch (error) {
      throw new Error('Invalid regex pattern: ' + error.message);
    }
  }
  
  // Remove old rule
  patternRules.delete(oldPattern);
  
  // Add new rule
  patternRules.set(newPattern, { groupId, type });
  
  await saveConfig();
  
  if (isEnabled) {
      console.log("updatePatternRule")
    // Ungroup tabs that matched the old pattern but don't match the new one
    const tabs = await browser.tabs.query({});
    for (const tab of tabs) {
      if (matchesPattern(tab.url, oldPattern) && !matchesPattern(tab.url, newPattern, type) && tab.groupId !== -1) {
          console.log("Ungroup - updatePatternRule")
        await browser.tabs.ungroup([tab.id]);
      }
    }
    
    // Regroup all tabs to apply new rules
    await groupExistingTabs();
  }
}

function getPatternRules() {
  return Array.from(patternRules.entries()).map(([pattern, ruleData]) => {
    const groupDef = groupDefinitions.get(ruleData.groupId);
    return {
      pattern,
      groupId: ruleData.groupId,
      type: ruleData.type || 'simple',
      groupName: groupDef ? groupDef.name : 'Unknown Group',
      groupColor: groupDef ? groupDef.color : 'grey'
    };
  });
}

// LEGACY COMPATIBILITY (for old UI)

async function addGroupConfig(pattern, groupName, color) {
  // Generate a unique group ID
  const groupId = `group_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
  
  // Add group definition
  await addGroupDefinition(groupId, groupName, color);
  
  // Add pattern rule
  await addPatternRule(pattern, groupId);
}

async function removeGroupConfig(pattern) {
  await removePatternRule(pattern);
}

function getGroupConfigs() {
  return getPatternRules().map(rule => ({
    pattern: rule.pattern,
    groupName: rule.groupName,
    color: rule.groupColor
  }));
}



// INITIALIZATION

async function initializeExtension() {
  try {
      initialized = false;
    console.log('Initializing Auto Tab Grouper...');
    
    // Load saved configuration
    await loadConfig();
    
    // Scan for existing groups that match our configurations
    await scanExistingGroups();
    
    // Initial grouping of existing tabs
    await groupExistingTabs();
    
    // Mark as initialized
    initialized = true;
    
    // save groupchanges to we do not recreate everything on restart..
    await saveConfig();
    console.log('Auto Tab Grouper initialized successfully');
  } catch (error) {
    console.error('Error initializing extension:', error);
  }
}

// MESSAGE HANDLING

function handleMessage(message, sender, sendResponse) {
    console.log("Message recieved: ", message)
    
  switch (message.action) {
    case 'ping':
      // Simple ping to test if background script is responsive
      sendResponse({ 
        pong: true, 
        timestamp: Date.now(),
        initialized: initialized
      });
      break;
      
    case 'toggle':
      toggleEnabled().then(enabled => {
        sendResponse({ enabled });
      }).catch(error => {
        console.error('Error toggling enabled state:', error);
        sendResponse({ error: error.message });
      });
      return true; // Keep message channel open for async response

      case 'toggleautogroupcreate':
          toggleautogroupcreate().then(autogroupcreate => {
              sendResponse({ autogroupcreate });
          }).catch(error => {
              console.error('Error toggling autogroupcreate state:', error);
              sendResponse({ error: error.message });
          });
          return true; // Keep message channel open for async responsev
      
    case 'toggleIgnorePinnedTabs':
      toggleIgnorePinnedTabs().then(ignorePinnedTabs => {
        sendResponse({ ignorePinnedTabs });
      }).catch(error => {
        console.error('Error toggling ignore pinned tabs:', error);
        sendResponse({ error: error.message });
      });
      return true; // Keep message channel open for async response

    case 'setTabPlacement':
      setTabPlacement(message.placement).then(tabPlacement => {
        sendResponse({ tabPlacement });
      }).catch(error => {
        console.error('Error setting tab placement:', error);
        sendResponse({ error: error.message });
      });
      return true; // Keep message channel open for async response
      
    case 'ungroup':
          console.log("Ungroup - handleMessage")
      ungroupAllTabs().then(() => {
        sendResponse({ success: true });
      }).catch(error => {
        console.error('Error ungrouping tabs:', error);
        sendResponse({ error: error.message });
      });
      return true;
      
    case 'regroup':
      groupExistingTabs().then(() => {
        sendResponse({ success: true });
      }).catch(error => {
        console.error('Error regrouping tabs:', error);
        sendResponse({ error: error.message });
      });
      return true;
      
    case 'getStatus':
      try {
        sendResponse({ 
          enabled: isEnabled,
          ignorePinnedTabs: ignorePinnedTabs,
          tabPlacement: tabPlacement,
          configs: getGroupConfigs(),
          groups: getGroupDefinitions(),
          rules: getPatternRules(),
        initialized: initialized,
        autogroupcreate: autogroupcreate
        });
      } catch (error) {
        console.error('Error getting status:', error);
        sendResponse({ error: error.message });
      }
      break;

    // Group definition management
    case 'addGroup':
      addGroupDefinition(
        message.groupId,
        message.name,
        message.color
      ).then(() => {
        sendResponse({ success: true });
      }).catch(error => {
        console.error('Error adding group:', error);
        sendResponse({ error: error.message });
      });
      return true;

    case 'removeGroup':
      removeGroupDefinition(message.groupId).then(() => {
        sendResponse({ success: true });
      }).catch(error => {
        console.error('Error removing group:', error);
        sendResponse({ error: error.message });
      });
      return true;

    case 'updateGroup':
      updateGroupDefinition(
        message.groupId,
        message.name,
        message.color
      ).then(() => {
        sendResponse({ success: true });
      }).catch(error => {
        console.error('Error updating group:', error);
        sendResponse({ error: error.message });
      });
      return true;

    // Pattern rule management  
    case 'addRule':
      addPatternRule(
        message.pattern,
        message.groupId,
        message.type || 'simple'
      ).then(() => {
        sendResponse({ success: true });
      }).catch(error => {
        console.error('Error adding rule:', error);
        sendResponse({ error: error.message });
      });
      return true;

    case 'removeRule':
      removePatternRule(message.pattern).then(() => {
        sendResponse({ success: true });
      }).catch(error => {
        console.error('Error removing rule:', error);
        sendResponse({ error: error.message });
      });
      return true;

    case 'updateRule':
      updatePatternRule(
        message.oldPattern,
        message.newPattern,
        message.groupId,
        message.type || 'simple'
      ).then(() => {
        sendResponse({ success: true });
      }).catch(error => {
        console.error('Error updating rule:', error);
        sendResponse({ error: error.message });
      });
      return true;

    case 'addConfig':
      addGroupConfig(
        message.pattern, 
        message.groupName, 
        message.color
      ).then(() => {
        sendResponse({ success: true });
      }).catch(error => {
        console.error('Error adding config:', error);
        sendResponse({ error: error.message });
      });
      return true;

    case 'removeConfig':
      removeGroupConfig(message.pattern).then(() => {
        sendResponse({ success: true });
      }).catch(error => {
        console.error('Error removing config:', error);
        sendResponse({ error: error.message });
      });
      return true;

    default:
      console.warn('Unknown message action:', message.action);
      sendResponse({ error: 'Unknown action' });
      break;
  }
}

function removeAllGroupsAndGroupDefinitions(){
    const groups =  getGroupConfigs();
    for (const g of groups) {
      removeGroupConfig(g.pattern);
    }
    
    const groupDefinitions = getGroupDefinitions();
    for (const gd of groupDefinitions) {
        removeGroupDefinition(gd.groupId);
    }
}

// START THE EXTENSION
initializeExtension();
