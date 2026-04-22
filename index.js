require('dotenv').config();

const axios = require('axios');

// Configuration
const PAT = process.env.AZURE_DEVOPS_PAT;
const ORGANIZATION = process.env.AZURE_DEVOPS_ORG;
const PROJECT = process.env.AZURE_DEVOPS_PROJECT;
const START_DATE = process.env.START_DATE || '2024-05-28T00:00:00Z'; // Default to 5/27/2024

// Target sprints in order
const TARGET_SPRINTS = [
  'PATRIOTS',
  'QUAKERS (RANCHO CUCAMONGA)',
  'RED SOX',
  'SAINTS',
  'TEXANS',
  'UNICORNS',
  'VIKINGS',
  'WAVE (SAN DIEGO FC)',
  'XTREME LA'
];

// Helper function to check if a sprint path contains one of our target sprints
function isTargetSprint(sprintPath) {
  if (!sprintPath) return false;
  // Extract the last part of the path (after last \ or /)
  const sprintName = sprintPath.split(/[\\/]/).pop();
  return TARGET_SPRINTS.includes(sprintName);
}

// Helper function to extract the target sprint name from a path
function getTargetSprintName(sprintPath) {
  if (!sprintPath) return null;
  // Extract the last part of the path (after last \ or /)
  const sprintName = sprintPath.split(/[\\/]/).pop();
  return TARGET_SPRINTS.includes(sprintName) ? sprintName : null;
}

if (!PAT || !ORGANIZATION || !PROJECT) {
  console.error('Please set environment variables: AZURE_DEVOPS_PAT, AZURE_DEVOPS_ORG, AZURE_DEVOPS_PROJECT');
  process.exit(1);
}

// Axios instance with auth
const adoAxios = axios.create({
  baseURL: `https://dev.azure.com/${ORGANIZATION}/${PROJECT}`,
  headers: {
    'Authorization': `Basic ${Buffer.from(`:${PAT}`).toString('base64')}`,
    'Content-Type': 'application/json'
  }
});

// Function to get all work item IDs
async function getWorkItemIds() {
  const allIds = [];
  let skip = 0;
  const batchSize = 5000; // Adjust as needed

  while (true) {
    try {
      const query = {
        query: `SELECT [System.Id] FROM WorkItems WHERE [System.TeamProject] = @project AND [System.ChangedDate] >= '${START_DATE}' ORDER BY [System.Id]`
      };

      const response = await adoAxios.post(`/_apis/wit/wiql?api-version=7.0&$top=${batchSize}&$skip=${skip}`, query);
      const ids = response.data.workItems.map(item => item.id);
      
      if (ids.length === 0) break; // No more items
      
      allIds.push(...ids);
      skip += batchSize;
      
      console.log(`Fetched ${allIds.length} work item IDs so far...`);
      
    } catch (error) {
      console.error('Error fetching work item IDs:', error.response?.data || error.message);
      break;
    }
  }

  return allIds;
}

// Function to get revisions for a work item
async function getWorkItemRevisions(id) {
  try {
    const response = await adoAxios.get(`/_apis/wit/workitems/${id}/revisions?api-version=7.0`);
    return response.data.value;
  } catch (error) {
    console.error(`Error fetching revisions for work item ${id}:`, error.response?.data || error.message);
    return [];
  }
}

// Function to extract target sprint transitions from revisions
function processRevisions(revisions) {
  const targetSprintPath = [];

  for (const revision of revisions) {
    const iterationPath = revision.fields?.['System.IterationPath'];
    if (isTargetSprint(iterationPath)) {
      const sprintName = getTargetSprintName(iterationPath);
      targetSprintPath.push(sprintName);
    }
  }

  return targetSprintPath;
}

// Function to get story points from latest revision
function getStoryPoints(revisions) {
  for (let i = revisions.length - 1; i >= 0; i--) {
    const points = revisions[i].fields?.['Microsoft.VSTS.Scheduling.StoryPoints'];
    if (points !== undefined) {
      return points;
    }
  }
  return 0; // Default if no story points
}

// Main analysis function
async function analyzeSprintMovements() {
  const workItemIds = await getWorkItemIds();
  console.log(`Found ${workItemIds.length} work items to analyze`);

  const transitionCounts = {}; // Track transitions between target sprints
  const transitionPoints = {}; // Track total points per transition
  const sprintStoryPoints = {}; // Track story points per sprint
  const sprintTicketCounts = {}; // Track ticket counts per sprint
  let totalCarriedPoints = 0; // Total points that moved between sprints
  let totalCarriedTickets = 0; // Total tickets that moved between sprints
  const sprintOrder = {}; // Track sprint order for display

  // Initialize sprint tracking
  TARGET_SPRINTS.forEach((sprint, index) => {
    sprintStoryPoints[sprint] = 0;
    sprintTicketCounts[sprint] = 0;
    sprintOrder[sprint] = index;
  });

  for (const id of workItemIds) {
    const revisions = await getWorkItemRevisions(id);
    if (revisions.length === 0) continue;

    const sprints = processRevisions(revisions);
    
    // Only process if ticket appeared in at least one target sprint
    if (sprints.length === 0) continue;

    const storyPoints = getStoryPoints(revisions);

    // Track each sprint appearance and transitions
    for (let i = 0; i < sprints.length; i++) {
      sprintStoryPoints[sprints[i]] = (sprintStoryPoints[sprints[i]] || 0) + storyPoints;
      sprintTicketCounts[sprints[i]] = (sprintTicketCounts[sprints[i]] || 0) + 1;

      // Track transitions between consecutive different sprints
      if (i > 0 && sprints[i] !== sprints[i - 1]) {
        const from = sprints[i - 1];
        const to = sprints[i];
        const transition = `${from} -> ${to}`;

        transitionCounts[transition] = (transitionCounts[transition] || 0) + 1;
        transitionPoints[transition] = (transitionPoints[transition] || 0) + storyPoints;
        
        totalCarriedPoints += storyPoints;
        totalCarriedTickets += 1;
      }
    }
  }

  // Calculate averages
  const averageCarriedPoints = totalCarriedTickets > 0 ? totalCarriedPoints / totalCarriedTickets : 0;

  // Output results
  console.log('\n=== SPRINT ANALYSIS RESULTS ===');
  console.log(`Target Sprints Analyzed: ${TARGET_SPRINTS.join(', ')}`);
  console.log(`\nWork items that appeared in target sprints: ${Object.values(sprintTicketCounts).reduce((a, b) => a + b, 0)}`);
  console.log(`Tickets carried over between target sprints: ${totalCarriedTickets}`);
  console.log(`Average story points per ticket carried over: ${averageCarriedPoints.toFixed(2)}`);

  console.log('\n=== STORY POINTS BY SPRINT ===');
  TARGET_SPRINTS.forEach(sprint => {
    const points = sprintStoryPoints[sprint] || 0;
    const tickets = sprintTicketCounts[sprint] || 0;
    const avgPerTicket = tickets > 0 ? (points / tickets).toFixed(2) : 0;
    console.log(`${sprint}: ${points} pts (${tickets} tickets, avg: ${avgPerTicket} pts/ticket)`);
  });

  console.log('\n=== SPRINT-TO-SPRINT TRANSITIONS ===');
  // Sort transitions in the order of TARGET_SPRINTS
  const sortedTransitions = Object.entries(transitionCounts)
    .sort(([transA], [transB]) => {
      const [fromA, toA] = transA.split(' -> ');
      const [fromB, toB] = transB.split(' -> ');
      const fromOrderA = sprintOrder[fromA] ?? 999;
      const fromOrderB = sprintOrder[fromB] ?? 999;
      if (fromOrderA !== fromOrderB) return fromOrderA - fromOrderB;
      return (sprintOrder[toA] ?? 999) - (sprintOrder[toB] ?? 999);
    });

  sortedTransitions.forEach(([transition, count]) => {
    const points = transitionPoints[transition];
    const avgPoints = (points / count).toFixed(2);
    console.log(`  ${transition}: ${count} tickets, ${points} total points (avg: ${avgPoints} pts/ticket)`);
  });

  console.log('\n=== CARRYOVER SUMMARY ===');
  console.log(`Total tickets carried over: ${totalCarriedTickets}`);
  console.log(`Total points carried over: ${totalCarriedPoints}`);
  console.log(`Average points per carryover: ${averageCarriedPoints.toFixed(2)}`);
}

// Run the analysis
analyzeSprintMovements().catch(console.error);