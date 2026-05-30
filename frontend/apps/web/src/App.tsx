import { useState, useEffect, useCallback } from 'react';
import { WorkflowPanel, useWorkflow } from '@video-workflow/workflow-orchestrator';
import { TaskList, StatusBadge, Button, formatBytes } from '@video-workflow/ui';
import type { Task, WorkflowConfig } from '@video-workflow/workflow-orchestrator';

const App = () => {
  const [activeTab, setActiveTab] = useState<'upload' | 'history'>('upload');
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(false);
  const [pageInfo, setPageInfo] = useState<{
    hasNextPage: boolean;
    hasPreviousPage: boolean;
    startCursor: string | null;
    endCursor: string | null;
  }>({
    hasNextPage: false,
    hasPreviousPage: false,
    startCursor: null,
    endCursor: null,
  });
  const [totalCount, setTotalCount] = useState(0);
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [createdAfter, setCreatedAfter] = useState<string>('');
  const [createdBefore, setCreatedBefore] = useState<string>('');

  const workflowConfig: WorkflowConfig = {
    apiBaseUrl: import.meta.env.VITE_API_BASE_URL || '',
    userId: import.meta.env.VITE_USER_ID || 'user-' + Math.random().toString(36).substr(2, 9),
    transcodeConfig: {
      outputFormat: 'webm',
      videoCodec: 'libvpx-vp9',
      audioCodec: 'libopus',
      quality: 30,
    },
    ffmpegCoreUrl: import.meta.env.VITE_FFMPEG_CORE_URL,
    ffmpegWasmUrl: import.meta.env.VITE_FFMPEG_WASM_URL,
  };

  const { listTasksPaginated } = useWorkflow(workflowConfig);

  const loadTasks = useCallback(async (cursor?: string, direction?: 'next' | 'prev') => {
    setLoading(true);
    try {
      const result = await listTasksPaginated({
        first: direction === 'prev' ? undefined : 10,
        after: direction === 'next' ? cursor : undefined,
        last: direction === 'prev' ? 10 : undefined,
        before: direction === 'prev' ? cursor : undefined,
        status: statusFilter || undefined,
        createdAfter: createdAfter || undefined,
        createdBefore: createdBefore || undefined,
      });

      setTasks(result.edges.map((edge: any) => edge.node));
      setPageInfo(result.pageInfo);
      setTotalCount(result.totalCount);
    } catch (e) {
      console.error('Failed to load tasks:', e);
    } finally {
      setLoading(false);
    }
  }, [listTasksPaginated, statusFilter, createdAfter, createdBefore]);

  useEffect(() => {
    if (activeTab === 'history') {
      loadTasks();
    }
  }, [activeTab, loadTasks]);

  const handleLoadMore = () => {
    loadTasks(pageInfo.endCursor || undefined, 'next');
  };

  const handleLoadPrev = () => {
    loadTasks(pageInfo.startCursor || undefined, 'prev');
  };

  const handleDownloadFile = (task: Task) => {
    const downloadUrl = `${workflowConfig.apiBaseUrl}/api/files/${task.id}/download`;
    window.open(downloadUrl, '_blank');
  };

  return (
    <div className="min-h-screen py-8 px-4">
      <div className="max-w-4xl mx-auto">
        <div className="text-center mb-8">
          <h1 className="text-4xl font-bold text-white mb-2">视频转码工作流</h1>
          <p className="text-white/80">基于 WebAssembly 的浏览器端视频处理系统</p>
        </div>

        <div className="bg-white/10 backdrop-blur-lg rounded-xl p-1 mb-6 inline-flex mx-auto block">
          <button
            onClick={() => setActiveTab('upload')}
            className={`px-6 py-2 rounded-lg font-medium transition-all ${
              activeTab === 'upload'
                ? 'bg-white text-purple-600 shadow-lg'
                : 'text-white/80 hover:text-white'
            }`}
          >
            上传转码
          </button>
          <button
            onClick={() => setActiveTab('history')}
            className={`px-6 py-2 rounded-lg font-medium transition-all ${
              activeTab === 'history'
                ? 'bg-white text-purple-600 shadow-lg'
                : 'text-white/80 hover:text-white'
            }`}
          >
            历史任务
          </button>
        </div>

        {activeTab === 'upload' && (
          <WorkflowPanel
            config={workflowConfig}
            callbackUrl={import.meta.env.VITE_CALLBACK_URL}
          />
        )}

        {activeTab === 'history' && (
          <div className="bg-white rounded-xl shadow-lg p-6">
          <div className="flex flex-wrap items-center justify-between mb-6 gap-4">
            <h2 className="text-xl font-bold text-gray-800">历史任务 ({totalCount})</h2>
            <Button size="sm" onClick={() => loadTasks()} disabled={loading}>
              {loading ? '加载中...' : '刷新'}
            </Button>
          </div>

          <div className="flex flex-wrap gap-4 mb-6 p-4 bg-gray-50 rounded-lg">
            <div className="flex flex-col">
              <label className="text-sm font-medium text-gray-700 mb-1">状态筛选</label>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-purple-500 focus:border-transparent"
              >
                <option value="">全部</option>
                <option value="pending">待处理</option>
                <option value="uploading">上传中</option>
                <option value="uploaded">已上传</option>
                <option value="transcoding">转码中</option>
                <option value="completed">已完成</option>
                <option value="failed">失败</option>
              </select>
            </div>
            <div className="flex flex-col">
              <label className="text-sm font-medium text-gray-700 mb-1">开始日期</label>
              <input
                type="date"
                value={createdAfter}
                onChange={(e) => setCreatedAfter(e.target.value)}
                className="px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-purple-500 focus:border-transparent"
              />
            </div>
            <div className="flex flex-col">
              <label className="text-sm font-medium text-gray-700 mb-1">结束日期</label>
              <input
                type="date"
                value={createdBefore}
                onChange={(e) => setCreatedBefore(e.target.value)}
                className="px-3 py-2 border border-gray-300 rounded-lg focus:ring-2 focus:ring-purple-500 focus:border-transparent"
              />
            </div>
          </div>

          {loading ? (
            <div className="text-center py-12 text-gray-500">
              <div className="animate-spin w-8 h-8 border-4 border-purple-200 border-t-purple-600 rounded-full mx-auto mb-4"></div>
              <p>加载中...</p>
            </div>
          ) : tasks.length === 0 ? (
            <div className="text-center py-12 text-gray-500">
              <p className="text-lg mb-2">暂无任务记录</p>
              <p className="text-sm">上传第一个视频开始使用吧</p>
            </div>
          ) : (
            <>
              <div className="space-y-3">
                {tasks.map((task) => (
                  <div
                    key={task.id}
                    className="flex items-center justify-between p-4 bg-gray-50 rounded-lg hover:bg-gray-100 transition-colors"
                  >
                    <div className="flex-1 min-w-0">
                      <p className="font-medium text-gray-800 truncate">
                        {task.original_filename}
                      </p>
                      <p className="text-sm text-gray-500">
                        {formatBytes(task.original_size)} ·{' '}
                        {new Date(task.created_at).toLocaleString('zh-CN')}
                      </p>
                    </div>
                    <div className="flex items-center gap-4">
                      {task.progress > 0 && task.status !== 'completed' && task.status !== 'failed' && (
                        <div className="text-right">
                          <p className="text-sm font-medium text-gray-700">{task.progress.toFixed(0)}%</p>
                          <div className="w-24 h-2 bg-gray-200 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-purple-500 transition-all"
                              style={{ width: `${task.progress}%` }}
                            />
                          </div>
                        </div>
                      )}
                      {task.status === 'completed' && (
                        <Button
                        size="sm"
                        onClick={() => handleDownloadFile(task)}
                      >
                        下载
                      </Button>
                    )}
                      <StatusBadge status={task.status} />
                    </div>
                  </div>
                ))}
              </div>

              <div className="flex items-center justify-between mt-6 pt-4 border-t border-gray-200">
                <Button
                  size="sm"
                  onClick={handleLoadPrev}
                  disabled={!pageInfo.hasPreviousPage || loading}
                >
                  上一页
                </Button>
                <span className="text-sm text-gray-500">
                  共 {totalCount} 条记录
                </span>
                <Button
                  size="sm"
                  onClick={handleLoadMore}
                  disabled={!pageInfo.hasNextPage || loading}
                >
                  下一页
                </Button>
              </div>
            </>
          )}
        </div>
      )}

        <div className="mt-8 text-center text-white/60 text-sm">
          <p>支持 MP4 上传 → 浏览器端 WebM 转码 · 断点续传 · 实时进度</p>
        </div>
      </div>
    </div>
  );
};

export default App;
