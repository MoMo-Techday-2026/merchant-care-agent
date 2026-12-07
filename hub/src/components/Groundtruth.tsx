import { Card, EmptyState } from './ui';

/** Cấu hình chung › Groundtruth: dữ liệu đối chiếu do Moni cập nhật mỗi tuần (W+1). Chưa nối nguồn: hiện trạng thái trống. */
export default function Groundtruth() {
  return <div className="section-gap">
    <Card title={<span className="inline wrap">Groundtruth<span className="source-tag">update from Moni Groundtruth W+1</span></span>}
      description="Dữ liệu groundtruth cập nhật hằng tuần từ Moni, chậm 1 tuần (W+1).">
      <div className="card-body"><EmptyState title="Chưa có dữ liệu groundtruth" text="Dữ liệu sẽ hiện ở đây sau lần đồng bộ đầu tiên từ Moni."/></div>
    </Card>
  </div>;
}
