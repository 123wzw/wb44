import os
import json
import uuid
import numpy as np
from datetime import datetime
from flask import Flask, request, jsonify, send_from_directory
from flask_cors import CORS

app = Flask(__name__, static_folder='../public', static_url_path='')
CORS(app)

DATA_DIR = os.path.join(os.path.dirname(__file__), 'data')
PRESETS_DIR = os.path.join(DATA_DIR, 'presets')
SNAPSHOTS_DIR = os.path.join(DATA_DIR, 'snapshots')

for d in [DATA_DIR, PRESETS_DIR, SNAPSHOTS_DIR]:
    os.makedirs(d, exist_ok=True)

PARAMS_FILE = os.path.join(DATA_DIR, 'params.json')


def _load_params():
    if os.path.exists(PARAMS_FILE):
        with open(PARAMS_FILE, 'r', encoding='utf-8') as f:
            return json.load(f)
    return {}


def _save_params(data):
    with open(PARAMS_FILE, 'w', encoding='utf-8') as f:
        json.dump(data, f, indent=2, ensure_ascii=False)


@app.route('/')
def index():
    return send_from_directory(app.static_folder, 'index.html')


@app.route('/<path:path>')
def static_files(path):
    return send_from_directory(app.static_folder, path)


@app.route('/api/parameters', methods=['GET'])
def get_parameters():
    params = _load_params()
    return jsonify(params)


@app.route('/api/parameters', methods=['POST'])
def save_parameters():
    data = request.get_json()
    if not data:
        return jsonify({'error': 'No data provided'}), 400

    data['saved_at'] = datetime.now().isoformat()
    _save_params(data)
    return jsonify({'message': '参数已保存', 'data': data})


@app.route('/api/presets', methods=['GET'])
def list_presets():
    presets = []
    if os.path.exists(PRESETS_DIR):
        for fname in sorted(os.listdir(PRESETS_DIR)):
            fpath = os.path.join(PRESETS_DIR, fname)
            if os.path.isfile(fpath) and fname.endswith('.json'):
                with open(fpath, 'r', encoding='utf-8') as f:
                    p = json.load(f)
                    p['_id'] = fname.replace('.json', '')
                    presets.append(p)
    return jsonify(presets)


@app.route('/api/presets', methods=['POST'])
def save_preset():
    data = request.get_json()
    if not data:
        return jsonify({'error': 'No data provided'}), 400

    name = data.get('name', '').strip()
    if not name:
        name = f"preset_{datetime.now().strftime('%Y%m%d_%H%M%S')}"

    preset_id = str(uuid.uuid4())[:8]
    data['_id'] = preset_id
    data['name'] = name
    data['created_at'] = datetime.now().isoformat()

    fpath = os.path.join(PRESETS_DIR, f'{preset_id}.json')
    with open(fpath, 'w', encoding='utf-8') as f:
        json.dump(data, f, indent=2, ensure_ascii=False)

    return jsonify({'message': f'预设 "{name}" 已保存', 'id': preset_id})


@app.route('/api/presets/<preset_id>', methods=['DELETE'])
def delete_preset(preset_id):
    fpath = os.path.join(PRESETS_DIR, f'{preset_id}.json')
    if os.path.exists(fpath):
        os.remove(fpath)
        return jsonify({'message': '预设已删除'})
    return jsonify({'error': '预设不存在'}), 404


@app.route('/api/snapshot', methods=['POST'])
def save_snapshot():
    data = request.get_json()
    if not data:
        return jsonify({'error': 'No data provided'}), 400

    snapshot_id = str(uuid.uuid4())[:8]
    data['_id'] = snapshot_id
    data['created_at'] = datetime.now().isoformat()

    fpath = os.path.join(SNAPSHOTS_DIR, f'{snapshot_id}.json')
    with open(fpath, 'w', encoding='utf-8') as f:
        json.dump(data, f, indent=2, ensure_ascii=False)

    return jsonify({'message': '快照已保存', 'id': snapshot_id})


@app.route('/api/preprocess', methods=['POST'])
def preprocess_data():
    data = request.get_json()
    if not data:
        return jsonify({'error': 'No data provided'}), 400

    operation = data.get('operation', 'normalize')

    if operation == 'normalize':
        grid_data = data.get('grid_data', [])
        if not grid_data:
            return jsonify({'error': 'No grid data provided'}), 400

        arr = np.array(grid_data, dtype=np.float32)
        min_val = arr.min()
        max_val = arr.max()
        if max_val - min_val > 1e-10:
            arr = (arr - min_val) / (max_val - min_val)
        else:
            arr = np.zeros_like(arr)

        return jsonify({
            'operation': 'normalize',
            'result': arr.tolist(),
            'original_range': [float(min_val), float(max_val)]
        })

    elif operation == 'downsample':
        grid_data = data.get('grid_data', [])
        factor = data.get('factor', 2)
        if not grid_data:
            return jsonify({'error': 'No grid data provided'}), 400

        arr = np.array(grid_data, dtype=np.float32)
        size = int(np.sqrt(arr.shape[0]))
        arr_2d = arr.reshape(size, size)
        new_size = size // factor
        if new_size < 1:
            return jsonify({'error': 'Factor too large'}), 400

        arr_2d = arr_2d[:new_size * factor, :new_size * factor]
        result = arr_2d.reshape(new_size, factor, new_size, factor).mean(axis=(1, 3))

        return jsonify({
            'operation': 'downsample',
            'result': result.flatten().tolist(),
            'original_size': size,
            'new_size': new_size
        })

    elif operation == 'compute_stats':
        grid_data = data.get('grid_data', [])
        if not grid_data:
            return jsonify({'error': 'No grid data provided'}), 400

        arr = np.array(grid_data, dtype=np.float32)
        stats = {
            'mean': float(np.mean(arr)),
            'std': float(np.std(arr)),
            'min': float(np.min(arr)),
            'max': float(np.max(arr)),
            'median': float(np.median(arr)),
            'total_energy': float(np.sum(arr ** 2)),
            'nonzero_count': int(np.count_nonzero(arr)),
            'total_count': int(arr.size)
        }
        return jsonify({'operation': 'compute_stats', 'stats': stats})

    else:
        return jsonify({'error': f'Unknown operation: {operation}'}), 400


@app.route('/api/health', methods=['GET'])
def health_check():
    return jsonify({
        'status': 'ok',
        'timestamp': datetime.now().isoformat(),
        'presets_count': len(os.listdir(PRESETS_DIR)) if os.path.exists(PRESETS_DIR) else 0
    })


if __name__ == '__main__':
    app.run(host='0.0.0.0', port=5000, debug=True)
