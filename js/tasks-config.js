export const TASKS = [
  { id: "task_1", name: "Task 1: Account Opening", si: "ගිණුමක් විවෘත කිරීම", ta: "கணக்கு திறப்பு" },
  { id: "task_2", name: "Task 2: Bill Payment", si: "බිල්පත් ගෙවීම", ta: "கட்டணம் செலுத்துதல்" },
  { id: "task_3", name: "Task 3: Vehicle Service Booking", si: "වාහන සේවාවක් වෙන්කරවා ගැනීම", ta: "வாகன சேவைக்கான முன்பதிவு" },
  { id: "task_4", name: "Task 4: Insurance Inquiry", si: "රක්ෂණ විමසීම්", ta: "காப்பீட்டு விசாரணை" },
  { id: "task_5", name: "Task 5: Loan Application", si: "ණය අයදුම්පත", ta: "கடன் விண்ணப்பம்" },
  { id: "task_6", name: "Task 6: Registration Renewal", si: "ලියාපදිංචිය අලුත් කිරීම", ta: "பதிவு புதுப்பித்தல்" },
  { id: "task_7", name: "Task 7: Spare Parts Inquiry", si: "අමතර කොටස් පිළිබඳ විමසීම්", ta: "உதிரிப் பாகங்கள் விசாரணை" },
  { id: "task_8", name: "Task 8: Warranty Support", si: "වගකීම් සහාය", ta: "உத்தரவாத உதவி" },
  { id: "task_9", name: "Task 9: Customer Support", si: "පාරිභෝගික සහාය", ta: "வாடிக்கையாளர் ஆதரவு" },
  { id: "task_10", name: "Task 10: General Inquiry", si: "සාමාන්‍ය විමසීම්", ta: "பொது விசாரணை" }
];

export const COUNTERS = [
  { id: "counter_1", number: 1, supportedTasks: ["task_1", "task_2", "task_3", "task_4"] },
  { id: "counter_2", number: 2, supportedTasks: ["task_3", "task_4", "task_5", "task_6"] },
  { id: "counter_3", number: 3, supportedTasks: ["task_5", "task_6", "task_7", "task_8"] },
  { id: "counter_4", number: 4, supportedTasks: ["task_7", "task_8", "task_9", "task_10"] }
];

export function getTaskName(taskId, language = "en") {
  const task = TASKS.find((item) => item.id === taskId);
  if (!task) return taskId;
  return language === "si" ? task.si : language === "ta" ? task.ta : task.name;
}
